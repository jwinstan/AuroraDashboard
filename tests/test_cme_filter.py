"""Verify donki_cmes() classifies Earth-directed vs glancing vs ambiguous CMEs
correctly, so the dashboard doesn't label every CME as Earth-directed.
"""
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from aurora import sources  # noqa: E402

UTC = timezone.utc


def _iso(dt):
    return dt.strftime("%Y-%m-%dT%H:%MZ")


def _cme(start, src, speed, enlil, ar=None):
    return {
        "activityID": f"TEST-{start}",
        "startTime": _iso(start),
        "sourceLocation": src,
        "activeRegionNum": ar,
        "cmeAnalyses": [{
            "isMostAccurate": True,
            "speed": speed,
            "halfAngle": 45,
            "type": "C",
            "enlilList": enlil,
        }],
    }


def test_enlil_summary_direct_hit():
    now = datetime.now(UTC)
    arr = now + timedelta(hours=24)
    arrivals, is_glancing, kp_peak = sources._enlil_summary([
        {"estimatedShockArrivalTime": _iso(arr), "isEarthGB": False,
         "kp_90": 4.0, "kp_135": 5.5, "kp_180": 5.0},
    ])
    assert len(arrivals) == 1
    assert is_glancing is False
    assert kp_peak == 5.5


def test_enlil_summary_glancing_blow():
    now = datetime.now(UTC)
    arr = now + timedelta(hours=18)
    arrivals, is_glancing, kp_peak = sources._enlil_summary([
        {"estimatedShockArrivalTime": _iso(arr), "isEarthGB": True,
         "kp_90": 0, "kp_135": 0, "kp_180": 0},
    ])
    assert is_glancing is True
    assert kp_peak == 0


def test_enlil_summary_ambiguous_when_no_impact_flags():
    now = datetime.now(UTC)
    arr = now + timedelta(hours=30)
    arrivals, is_glancing, kp_peak = sources._enlil_summary([
        {"estimatedShockArrivalTime": _iso(arr)},
    ])
    assert len(arrivals) == 1
    assert is_glancing is None
    assert kp_peak is None


def test_enlil_summary_newer_impactlist_schema():
    now = datetime.now(UTC)
    arr = now + timedelta(hours=20)
    arrivals, is_glancing, kp_peak = sources._enlil_summary([
        {"estimatedShockArrivalTime": _iso(arr),
         "impactList": [
            {"location": "Mercury", "isGlancingBlow": False},
            {"location": "Earth",   "isGlancingBlow": False},
         ],
         "kp_135": 6.0},
    ])
    assert is_glancing is False
    assert kp_peak == 6.0


def test_enlil_summary_any_direct_overrides_glancing():
    """If any run in a multi-run analysis says direct hit, surface that."""
    now = datetime.now(UTC)
    a1 = now + timedelta(hours=22)
    a2 = now + timedelta(hours=26)
    _, is_glancing, kp_peak = sources._enlil_summary([
        {"estimatedShockArrivalTime": _iso(a1), "isEarthGB": True,  "kp_135": 3.0},
        {"estimatedShockArrivalTime": _iso(a2), "isEarthGB": False, "kp_135": 5.0},
    ])
    assert is_glancing is False
    assert kp_peak == 5.0


def test_donki_cmes_classifies_three_branches():
    """Mixed payload: direct-hit, glancing, and ambiguous CMEs should all
    pass through donki_cmes and carry the right is_glancing/kp_peak fields."""
    now = datetime.now(UTC)
    launch = now - timedelta(hours=12)
    direct = _cme(
        launch, "N05E10", 1100,
        [{"estimatedShockArrivalTime": _iso(now + timedelta(hours=24)),
          "isEarthGB": False, "kp_135": 6.0}],
        ar=4583,
    )
    glancing = _cme(
        launch, "S20W60", 650,
        [{"estimatedShockArrivalTime": _iso(now + timedelta(hours=30)),
          "isEarthGB": True, "kp_90": 0, "kp_135": 0}],
    )
    ambiguous = _cme(
        launch, "", 800,
        [{"estimatedShockArrivalTime": _iso(now + timedelta(hours=40))}],
    )
    payload = [direct, glancing, ambiguous]
    with patch.object(sources, "fetch", return_value=payload):
        out = sources.donki_cmes(days_back=2, window_before_h=24, window_after_h=72)
    assert len(out) == 3
    by_src = {c["source"]: c for c in out}
    assert by_src["N05E10"]["is_glancing"] is False
    assert by_src["N05E10"]["kp_peak"] == 6.0
    assert by_src["S20W60"]["is_glancing"] is True
    assert by_src["S20W60"]["kp_peak"] == 0
    assert by_src["?"]["is_glancing"] is None
    assert by_src["?"]["kp_peak"] is None


def test_donki_cmes_still_requires_an_arrival_time():
    """CMEs without any Enlil arrival remain filtered out (unchanged behaviour)."""
    now = datetime.now(UTC)
    launch = now - timedelta(hours=6)
    no_arrival = _cme(launch, "N00W00", 900, [{"isEarthGB": False, "kp_135": 4.0}])
    with patch.object(sources, "fetch", return_value=[no_arrival]):
        out = sources.donki_cmes()
    assert out == []
