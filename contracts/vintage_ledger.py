# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }

import csv
import json

from genlayer import *


SOURCE = "https://www2.census.gov/programs-surveys/popest/datasets/2020-{0}/state/totals/NST-EST{0}-ALLDATA.csv"
STATE_CODES = frozenset((
    "01 02 04 05 06 08 09 10 11 12 13 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 "
    "30 31 32 33 34 35 36 37 38 39 40 41 42 44 45 46 47 48 49 50 51 53 54 55 56"
).split())


def _encode(value) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


def _acquire(vintage: int, estimate_year: int, states: list[str]) -> list[int]:
    response = gl.nondet.web.get(SOURCE.format(vintage))
    if response.status != 200 or len(response.body) > 96_000:
        raise gl.vm.UserError("Census release unavailable")
    try:
        rows = csv.reader(response.body.decode("utf-8-sig").splitlines(), strict=True)
        header = next(rows)
        fields = ("SUMLEV", "STATE", "POPESTIMATE" + str(estimate_year))
        if any(header.count(field) != 1 for field in fields):
            raise ValueError("Missing or duplicate fields")
        level_index, state_index, count_index = (header.index(field) for field in fields)
        selected = {}
        for row in rows:
            if len(row) != len(header):
                raise ValueError("Invalid row width")
            if row[level_index] != "040" or row[state_index] not in states:
                continue
            state, value = row[state_index], row[count_index]
            if state in selected or not 1 <= len(value) <= 9 or not value.isascii() or not value.isdecimal():
                raise ValueError("Invalid state estimate")
            count = int(value)
            if not 0 < count <= 100_000_000:
                raise ValueError("Out-of-range state estimate")
            selected[state] = count
        return [selected[state] for state in states]
    except (csv.Error, KeyError, StopIteration, ValueError):
        raise gl.vm.UserError("Invalid or incomplete Census estimates")


def _report(vintage: int, estimate_year: int, states: list[str], before: list[int], after: list[int]) -> dict:
    postings = [{"state": state, "before": old, "after": new, "delta": new - old}
                for state, old, new in zip(states, before, after, strict=True)]
    upward = sum(max(posting["delta"], 0) for posting in postings)
    downward = sum(max(-posting["delta"], 0) for posting in postings)
    return {"vintage": vintage, "estimate_year": estimate_year, "source": SOURCE.format(vintage),
            "kind": "opening" if sum(before) == 0 else "revision", "postings": postings,
            "before_total": sum(before), "after_total": sum(after), "upward": upward,
            "downward": downward, "net": upward - downward}


class VintageLedger(gl.Contract):
    estimate_year: u32
    next_vintage: u32
    cohort: str
    journal: TreeMap[str, str]

    def __init__(self, estimate_year: u32, states: list[str]):
        if not 2020 <= estimate_year <= 2024:
            raise gl.vm.UserError("Estimate year must be between 2020 and 2024")
        if not 2 <= len(states) <= 12 or len(states) != len(set(states)) or any(code not in STATE_CODES for code in states):
            raise gl.vm.UserError("Configure two to twelve distinct state or DC codes")
        self.estimate_year = estimate_year
        self.next_vintage = u32(max(2023, int(estimate_year)))
        self.cohort = _encode(sorted(states))

    @gl.public.write
    def post(self, vintage: u32) -> dict:
        release = int(vintage)
        if release > 2025 or release != int(self.next_vintage):
            raise gl.vm.UserError("Post the next supported Census vintage")
        states = json.loads(self.cohort)
        year = int(self.estimate_year)
        previous = self.get_posting(u32(release - 1))
        before = [row["after"] for row in previous["postings"]] if previous else [0] * len(states)

        def observe():
            after = _acquire(release, year, states)
            return _encode(_report(release, year, states, before, after))

        def validate(leader):
            if not isinstance(leader, gl.vm.Return):
                return False
            try:
                return observe() == leader.calldata
            except gl.vm.UserError:
                return False

        accepted = gl.vm.run_nondet_unsafe(observe, validate)
        self.journal[str(release)] = accepted
        self.next_vintage = u32(release + 1)
        return json.loads(accepted)

    @gl.public.view
    def get_posting(self, vintage: u32) -> dict | None:
        key = str(int(vintage))
        return json.loads(self.journal[key]) if key in self.journal else None

    @gl.public.view
    def ledger(self) -> dict:
        next_vintage = int(self.next_vintage)
        latest = self.get_posting(u32(next_vintage - 1))
        return {"estimate_year": int(self.estimate_year), "states": json.loads(self.cohort),
                "next_vintage": next_vintage if next_vintage <= 2025 else None, "latest": latest}
