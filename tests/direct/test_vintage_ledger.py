import re

import pytest


SOURCE = "https://www2.census.gov/programs-surveys/popest/datasets/2020-{0}/state/totals/NST-EST{0}-ALLDATA.csv"
HEADER = "SUMLEV,STATE,NAME,POPESTIMATE2022\n"


@pytest.fixture
def contract(direct_deploy):
    return direct_deploy("contracts/vintage_ledger.py", 2022, ["32", "06"], sdk_version="v0.2.16")


def body(first, second):
    return HEADER + f'040,32,Nevada,{second}\n040,06,"California, US",{first}\n010,00,United States,10000\n'


def provide(vm, vintage, raw, status=200):
    vm.clear_mocks()
    vm.mock_web(re.escape(SOURCE.format(vintage)), {"status": status, "body": raw.encode("utf-8")})


def test_revisions_reverse_postings_and_reconcile_both_totals(direct_vm, contract, direct_bob):
    assert contract.ledger() == {"estimate_year": 2022, "states": ["06", "32"], "next_vintage": 2023, "latest": None}
    reports = []
    for vintage, values in [(2023, [100, 80]), (2024, [107, 69]), (2025, [99, 77])]:
        provide(direct_vm, vintage, body(*values))
        with direct_vm.prank(direct_bob):
            report = contract.post(vintage)
        assert direct_vm.run_validator() is True
        reports.append(report)
        assert report == contract.get_posting(vintage)
        assert [row["after"] for row in report["postings"]] == values
        assert report["after_total"] == sum(values)
        assert report["before_total"] + report["net"] == report["after_total"]
        assert report["upward"] - report["downward"] == report["net"]
    assert [report["kind"] for report in reports] == ["opening", "revision", "revision"]
    assert [report["net"] for report in reports] == [180, -4, 0]
    assert reports[-1]["upward"] == reports[-1]["downward"] == 8
    assert contract.ledger()["next_vintage"] is None
    assert contract.ledger()["latest"] == reports[-1]


def test_refetch_checks_relevant_rows_even_when_the_total_is_identical(direct_vm, contract):
    provide(direct_vm, 2023, body(100, 80))
    contract.post(2023)
    reordered = "\ufeff" + HEADER + "040,06,CA,100\n040,32,NV,80\n"
    provide(direct_vm, 2023, reordered)
    assert direct_vm.run_validator() is True
    provide(direct_vm, 2023, body(101, 79))
    assert direct_vm.run_validator() is False


@pytest.mark.parametrize("raw", [
    HEADER + "040,06,California,100\n",
    body(100, 80) + "040,06,California,100\n",
    body("1e2", 80),
    body(100, 80).replace("POPESTIMATE2022", "POPESTIMATE2021"),
    body(100, 80).replace('"California, US"', "California, US"),
])
def test_missing_duplicates_and_bad_schema_do_not_advance(direct_vm, contract, raw):
    provide(direct_vm, 2023, raw)
    with direct_vm.expect_revert("Invalid or incomplete Census estimates"):
        contract.post(2023)
    assert contract.ledger()["next_vintage"] == 2023
    assert contract.get_posting(2023) is None


def test_skip_replay_and_unavailable_origin_fail_closed(direct_vm, contract):
    with direct_vm.expect_revert("Post the next supported Census vintage"):
        contract.post(2024)
    provide(direct_vm, 2023, body(100, 80), status=503)
    with direct_vm.expect_revert("Census release unavailable"):
        contract.post(2023)
    provide(direct_vm, 2023, body(100, 80))
    contract.post(2023)
    with direct_vm.expect_revert("Post the next supported Census vintage"):
        contract.post(2023)
    assert contract.ledger()["next_vintage"] == 2024
