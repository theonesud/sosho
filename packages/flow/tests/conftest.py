from collections.abc import Iterator

import pytest
from live_cleanup import forget_new_test_rows, snapshot


@pytest.fixture(scope="session", autouse=True)
def clean_live_database() -> Iterator[None]:
    before = snapshot()
    yield
    if before is not None:
        forget_new_test_rows(before)
