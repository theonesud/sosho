import pytest
from sosho_engine.errors import BadRequestError
from sosho_engine.execution.model import (
    NodeStarted,
    event_id,
    is_after,
    parse_event_id,
)


def test_event_id_encodes_attempt_and_seq() -> None:
    assert event_id(NodeStarted(attempt=2, seq=1, node="a")) == "2:1"


def test_a_new_attempt_sorts_after_a_long_earlier_attempt() -> None:
    last = parse_event_id("0:40")
    assert is_after(NodeStarted(attempt=1, seq=1, node="a"), last)
    assert not is_after(NodeStarted(attempt=0, seq=40, node="a"), last)
    assert is_after(NodeStarted(attempt=0, seq=41, node="a"), last)


def test_missing_last_event_id_starts_at_the_beginning() -> None:
    assert parse_event_id(None) == (0, 0)
    assert is_after(NodeStarted(attempt=0, seq=1, node="a"), parse_event_id(None))


@pytest.mark.parametrize("raw", ["7", "a:b", "1:2:3", "-1:2", ""])
def test_a_malformed_last_event_id_is_a_bad_request(raw: str) -> None:
    with pytest.raises(BadRequestError):
        parse_event_id(raw)
