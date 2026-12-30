"""One odd row does not close an Oura file. It is never guessed, joined to another one or left uncounted."""

from datetime import date

import pandas as pd
import pytest
from components.activity import workout_minutes
from data.oura_files import ExportError, ExportProvider
from data.sleep_totals import daily_totals

FIRST, SECOND, THIRD = date(2026, 5, 2), date(2026, 5, 3), date(2026, 5, 4)
STAGES = {"deep_sleep_duration": 3600, "light_sleep_duration": 14400, "rem_sleep_duration": 7200, "awake_time": 3600}


def _night(day=FIRST, **extra):
    return {
        "id": f"night-{day}",
        "day": day,
        "type": "long_sleep",
        "total_sleep_duration": 25200,
        **STAGES,
        "average_hrv": 45,
        "latency": 600,
        "efficiency": 88,
        "bedtime_start": f"{day}T00:00:00-04:00",
        "bedtime_end": f"{day}T08:00:00-04:00",
        "note": "",
        **extra,
    }


def _workout(**extra):
    return {
        "day": FIRST,
        "activity": "running",
        "calories": 300,
        "label": "",
        "start_datetime": f"{FIRST}T10:00:00-04:00",
        "end_datetime": f"{FIRST}T10:30:00-04:00",
        **extra,
    }


def _text(*rows):
    """Original files separate cells with semicolons and never quote them."""
    lines = [";".join(rows[0]), *(";".join("" if v is None else str(v) for v in row.values()) for row in rows)]
    return "\n".join(lines) + "\n"


def _open(sleepmodel, **others):
    files = {"sleepmodel": sleepmodel, **others}
    return ExportProvider([(f"{name}.csv", text.encode()) for name, text in files.items()])


def _sleep_days(provider):
    return [row["day"] for row in provider._fetch("sleep")]


@pytest.mark.parametrize("extra", [{"type": "deleted", "total_sleep_duration": None}, {"type": "rest"}])
def test_an_empty_period_is_a_normal_row(extra):
    period = _night(SECOND, **{"total_sleep_duration": 0, "bedtime_end": f"{SECOND}T00:00:00-04:00", **extra})
    p = _open(_text(_night(), period))
    assert p.row_issues == {} and len(p._fetch("sleep")) == 2
    assert p.available_nights(FIRST, SECOND) == [FIRST]
    totals = daily_totals(p.sleep_episodes(FIRST, SECOND), "America/Toronto")
    assert totals["total"].tolist() == [420]


@pytest.mark.parametrize(
    ("field", "value", "reading"),
    [
        ("latency", -30, "latency"),
        ("latency", "1.200", "latency"),
        ("latency", "1,200", "latency"),
        ("efficiency", 101, "efficiency"),
        ("average_hrv", "private", "average_hrv"),
        ("deep_sleep_duration", 200000, "deep_sleep"),
        ("total_sleep_duration", "7:00:00", "total_sleep"),
        ("bedtime_start", "2026-05-03T00:00:00", "bedtime_start"),
    ],
)
def test_an_impossible_value_is_missing_and_the_rest_of_the_night_stays(field, value, reading):
    p = _open(_text(_night(), _night(SECOND, **{field: value})))
    sound, odd = p.sleep_session(FIRST), p.sleep_session(SECOND)
    assert odd[reading] is None
    assert [name for name in sound if (sound[name] is None) != (odd[name] is None)] == [reading]
    assert p.nights == 2
    assert p.row_issues == {"sleepmodel.csv": (0, 1)}
    assert (p.row_issues["sleepmodel.csv"].skipped, p.row_issues["sleepmodel.csv"].emptied) == (0, 1)


@pytest.mark.parametrize("end", [f"{SECOND}T00:00:00-04:00", "2026-05-02T22:00:00-04:00"])
def test_a_night_that_cannot_contain_its_sleep_has_no_bedtimes(end):
    p = _open(_text(_night(), _night(SECOND, bedtime_end=end)))
    session = p.sleep_session(SECOND)
    assert session["bedtime_start"] is None and session["bedtime_end"] is None
    assert session["total_sleep"] == 25200
    assert p.row_issues["sleepmodel.csv"] == (0, 1)


def test_an_unreadable_nap_leaves_the_day_unknown_instead_of_too_short():
    nap = _night(id="nap", type="late_nap", total_sleep_duration=-60, bedtime_start=None, bedtime_end=None)
    p = _open(_text(_night(), nap, _night(SECOND)))
    totals = daily_totals(p.sleep_episodes(FIRST, SECOND), "America/Toronto")
    assert totals["main"].tolist() == [420, 420]
    assert pd.isna(totals["total"].iloc[0]) and totals["total"].iloc[1] == 420


@pytest.mark.parametrize(
    "row",
    [
        "x;2026-05-03;long_sleep",
        _text(_night(SECOND)).splitlines()[1] + ";",
        _text(_night(SECOND)).splitlines()[1] + ";unexpected",
        _text(_night(SECOND)).splitlines()[1].replace("25200", "25;200"),
        _text(_night("private")).splitlines()[1],
        _text(_night("2026-02-30")).splitlines()[1],
        _text(_night(SECOND, type="")).splitlines()[1],
        _text(_night(SECOND, type="private text")).splitlines()[1],
    ],
)
def test_a_row_that_cannot_be_placed_is_left_out_and_counted(row):
    p = _open(_text(_night()) + row + "\n" + _text(_night(THIRD)).splitlines()[1])
    assert _sleep_days(p) == [str(FIRST), str(THIRD)]
    assert p.row_issues == {"sleepmodel.csv": (1, 0)}


def test_a_separator_at_the_end_of_every_line_does_not_shift_columns():
    text = _text(_night(), _night(SECOND))
    expected = _open(text)._records
    p = _open(text.replace("\n", ";;\n") + ";;;\n\n")
    assert p._records == expected and p.row_issues == {}
    # The extra columns have no name, so a value there means that the row is shifted.
    p = _open(text.replace("\n", ";\n") + _text(_night(THIRD)).splitlines()[1] + ";private\n")
    assert p._records == expected and p.row_issues == {"sleepmodel.csv": (1, 0)}


@pytest.mark.parametrize("header,first,second", [(";", "", ""), ("", ";", ";"), (";;", ";", ";;")])
def test_only_unnamed_empty_padding_can_vary_between_lines(header, first, second):
    rows = ["day;type;total_sleep_duration", "2026-05-02;long_sleep;25200", "2026-05-03;long_sleep;24900"]
    text = "\n".join(row + suffix for row, suffix in zip(rows, (header, first, second)))
    p = _open(text, dailysleep="day;score;\n2026-05-02;89\n2026-05-03;87;")
    assert [row["total_sleep_duration"] for row in p._fetch("sleep")] == [25200, 24900]
    assert [row["score"] for row in p._fetch("daily_sleep")] == [89, 87]
    assert not p.row_issues


@pytest.mark.parametrize("bad", ["12.000", "12,000", "25.200", "26000.5", "1_000", "1e3"])
def test_an_ambiguous_integer_never_turns_into_a_short_night_or_a_small_step_count(bad):
    p = _open(
        f"day;type;total_sleep_duration\n2026-05-02;long_sleep;{bad}\n2026-05-03;long_sleep;24900.0",
        dailyactivity=f"day;steps\n2026-05-01;{bad}\n2026-05-02;7100.0",
    )
    assert [row["total_sleep_duration"] for row in p._fetch("sleep")] == [None, 24900]
    assert [row["steps"] for row in p._fetch("daily_activity")] == [None, 7100]
    assert p.row_issues == {"sleepmodel.csv": (0, 1), "dailyactivity.csv": (0, 1)}
    assert p.nights == 2 and p.measured_nights == 1


def test_an_exact_copy_counts_once():
    p = _open(
        _text(_night(), _night(SECOND), _night(SECOND)),
        dailysleep="day;score\n2026-05-02;80\n2026-05-02;80\n",
        workout=_text(_workout(), _workout()),
    )
    assert _sleep_days(p) == [str(FIRST), str(SECOND)]
    assert len(p._fetch("daily_sleep")) == len(p._fetch("workout")) == 1
    assert p.row_issues == {}


@pytest.mark.parametrize(
    ("name", "text"),
    [
        ("sleepmodel", _text(_night(), _night(SECOND), _night(SECOND, average_hrv=46))),
        ("sleepmodel", _text(_night(), _night(SECOND), _night(THIRD, id=f"night-{SECOND}"))),
        # One unusable version does not prove the other one right.
        ("sleepmodel", _text(_night(), _night(SECOND), _night(SECOND, latency=-30))),
        ("sleepmodel", _text(_night(), _night(SECOND), _night(SECOND, type="private text"))),
        ("sleepmodel", _text(_night(), _night(SECOND), _night(SECOND, note="private"))),
        ("sleepmodel", _text(_night(id=""), _night(id="", average_hrv=46))),
        # The same score on the same date, but from two accounts.
        ("dailysleep", "id;day;score\nprivate-a;2026-05-02;80\nprivate-b;2026-05-02;80\n"),
        (
            "dailyactivity",
            "day;steps;resting_time\n2026-05-02;1;1\n2026-05-03;1;1\n2026-05-04;5;-1\n2026-05-04;5;1\n",
        ),
    ],
)
def test_two_versions_of_a_record_are_refused(name, text):
    with pytest.raises(ExportError, match=f"Two versions of a record in {name}.csv") as error:
        _open(**{"sleepmodel": _text(_night()), name: text})
    assert "private" not in str(error.value)


@pytest.mark.parametrize("glue", ["", "\n", "\n﻿"])
def test_two_exports_in_one_file_are_never_mixed(glue):
    first, second = _text(_night()).rstrip("\n"), _text(_night(SECOND))
    with pytest.raises(ExportError, match="second header in sleepmodel.csv"):
        _open(first + glue + second)
    # The other account can have its columns in another order.
    with pytest.raises(ExportError, match="second header in sleepmodel.csv"):
        _open(first + glue + _text(dict(reversed(_night(SECOND).items()))))
    scores = "day;score\n2026-05-02;80"
    with pytest.raises(ExportError, match="second header in dailysleep.csv"):
        _open(first, dailysleep=scores + glue + "day;score\n2026-05-03;71\n")


def test_a_workout_without_an_end_keeps_its_day_with_an_unknown_duration():
    p = _open(_text(_night()), workout=_text(_workout(end_datetime=None), _workout(day=SECOND)))
    assert p.workouts(FIRST, FIRST).iloc[0][["activity", "calories"]].tolist() == ["running", 300]
    minutes = workout_minutes(p.workouts(FIRST, SECOND)).set_index("day")["duration_min"]
    assert pd.isna(minutes[str(FIRST)]) and minutes[str(SECOND)] == 30
    assert p.row_issues == {}


def test_a_workout_that_ends_before_it_starts_is_counted_and_keeps_its_day():
    reversed_times = _workout(day=SECOND, end_datetime=f"{FIRST}T09:00:00-04:00")
    p = _open(_text(_night()), workout=_text(_workout(), reversed_times))
    row = p.workouts(SECOND, SECOND).iloc[0]
    assert row["start_datetime"] is None and row["end_datetime"] is None
    assert p.row_issues == {"workout.csv": (0, 1)}


@pytest.mark.parametrize("label", ['"5k" race', '"5k race', '5k "race"', '"5k"', '"'])
def test_a_quote_in_a_label_does_not_hide_a_row(label):
    rows = [_workout(), _workout(day=SECOND, label=label), _workout(day=THIRD)]
    p = _open(_text(_night()), workout=_text(*rows))
    assert [row["day"] for row in p._fetch("workout")] == [str(FIRST), str(SECOND), str(THIRD)]
    assert all(row["activity"] == "running" and row["calories"] == 300 for row in p._fetch("workout"))
    assert p.row_issues == {}


def test_stray_quotes_never_join_two_rows():
    # Read as CSV, the two labels are one cell. The first date would get the times of the second one.
    days = [date(2026, 5, n) for n in range(1, 6)]
    rows = [_workout(day=day) for day in days]
    rows[1] |= {"label": '"5k'}
    rows[2] |= {"label": '10k"', "end_datetime": f"{FIRST}T18:00:00-04:00"}
    p = _open(_text(_night()), workout=_text(*rows))
    assert [row["day"] for row in p._fetch("workout")] == [str(days[n]) for n in (0, 3, 4)]
    assert p.row_issues == {"workout.csv": (2, 0)}


def test_a_line_break_inside_a_quoted_cell_is_still_one_row():
    p = _open(_text(_night(), _night(SECOND, note='"two\nlines; or ""three"""'), _night(THIRD)))
    assert p.nights == 3 and p.row_issues == {}


@pytest.mark.parametrize("invalid", ["-1", "NaN", "1.200", "12.000", "unknown"])
def test_an_unreadable_duration_preserves_steps_and_scores(invalid):
    rows = ["01;3000;80;600", "02;4000;80;600", f"03;5000;80;{invalid}", "04;6000;101;600"]
    text = "\n2026-05-".join(["day;steps;score;resting_time", *rows])
    p = _open(_text(_night()), dailyactivity=text)
    assert [(row["day"], row["steps"], row["score"]) for row in p._fetch("daily_activity")] == [
        ("2026-05-01", 3000, 80),
        ("2026-05-02", 4000, 80),
        ("2026-05-03", 5000, 80),
        ("2026-05-04", 6000, None),
    ]
    assert p._fetch("daily_activity")[2].get("resting_time") is None
    assert p.row_issues == {"dailyactivity.csv": (0, 2)}


@pytest.mark.parametrize("field", ["active_calories", "total_calories"])
@pytest.mark.parametrize("bad", ["1.250", "1,250", "1.000", "0.25", "2_000", "2e3"])
def test_ambiguous_daily_calories_do_not_change_other_activity_readings(field, bad):
    other = "total_calories" if field == "active_calories" else "active_calories"
    activity = (
        f"day;steps;score;{field};{other}\n"
        "2026-05-02;0;75;0;813.0\n"
        f"2026-05-03;7345;91;{bad};950\n"
        "2026-05-04;8381;88;1250;1416\n"
    )
    provider = _open(_text(_night()), dailyactivity=activity)
    first, second, last = provider._fetch("daily_activity")
    assert (first[field], first[other]) == (0, 813)
    assert (second["day"], second["steps"], second["score"], second[other]) == ("2026-05-03", 7345, 91, 950)
    assert second.get(field) is None
    assert (last[field], last[other]) == (1250, 1416)
    assert provider.row_issues == {"dailyactivity.csv": (0, 1)}


@pytest.mark.parametrize("contributors", ['{"total_sleep":101}', '{"total_sleep":-1}', "[90,80]"])
def test_invalid_contributors_leave_the_score_on_its_original_day(contributors):
    daily = f'day;score;contributors\n2026-05-02;92;{{"total_sleep":89}}\n2026-05-03;83;{contributors}\n'
    p = _open(_text(_night(), _night(SECOND)), dailysleep=daily)
    first, second = p._fetch("daily_sleep")
    assert first["contributors"] == {"total_sleep": 89}
    assert (second["day"], second["score"], second["contributors"]) == ("2026-05-03", 83, {})
    assert p.row_issues == {"dailysleep.csv": (0, 1)}


@pytest.mark.parametrize("outside", ["1999-12-31", "2101-01-01"])
def test_an_out_of_range_date_cannot_move_the_first_or_last_night(outside):
    p = _open(_text(_night(), _night(outside), _night(SECOND)))
    assert _sleep_days(p) == [str(FIRST), str(SECOND)]
    assert p.last_night == SECOND
    assert p.row_issues == {"sleepmodel.csv": (1, 0)}


def test_a_file_with_more_doubtful_rows_than_sound_ones_is_refused():
    milliseconds = [_night(day, total_sleep_duration=25_200_000) for day in (SECOND, THIRD)]
    with pytest.raises(ExportError, match="sleepmodel.csv near line 3"):
        _open(_text(_night(), *milliseconds))
    with pytest.raises(ExportError, match="sleepmodel.csv as UTF-8"):
        ExportProvider([("sleepmodel.csv", _text(_night()).encode() + b"\xff")])


def test_the_row_limit_includes_rows_that_are_left_out(monkeypatch):
    monkeypatch.setattr("data.oura_files.MAX_ROWS", 2)
    assert _open(_text(_night()) + "private\n").row_issues == {"sleepmodel.csv": (1, 0)}
    with pytest.raises(ExportError, match="Limit each file to 2 rows"):
        _open(_text(_night()) + "private\n" * 2)
