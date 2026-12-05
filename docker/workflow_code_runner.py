import contextlib
import io
import json
import sys
import traceback

MAX_REPLY_BYTES = 1_048_576


def _plain(value: object) -> object:
    for name in ("tolist", "item"):
        method = getattr(value, name, None)
        if callable(method):
            return method()
    raise TypeError(f"the result contains a {type(value).__name__}, which is not JSON")


def _last_line() -> str:
    lines = traceback.format_exc().strip().splitlines()
    return (lines[-1] if lines else "unknown error")[:1000]


def _call(request: dict[str, object]) -> object:
    namespace: dict[str, object] = {"__name__": "workflow_code"}
    sink = io.StringIO()
    with contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
        exec(compile(str(request["code"]), "code", "exec"), namespace)  # noqa: S102
        function = namespace[str(request["function"])]
        inputs = request["inputs"]
        if not callable(function) or not isinstance(inputs, dict):
            raise TypeError("the request is not valid")
        return function(**inputs)


def main() -> int:
    try:
        request = json.loads(sys.stdin.read())
        result = _call(request)
        reply = json.dumps({"ok": True, "result": result}, default=_plain, allow_nan=False)
    except BaseException:
        reply = json.dumps({"ok": False, "error": _last_line()})
    if len(reply.encode()) > MAX_REPLY_BYTES:
        reply = json.dumps({"ok": False, "error": "The result is larger than 1 MB."})
    sys.stdout.write(reply)
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
