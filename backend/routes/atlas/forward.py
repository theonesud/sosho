import httpx
from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse

from backend.routes.errors import envelope

SERVICE_HEADER = "X-Sosho-Atlas-Token"
REQUEST_HEADERS = ("if-none-match", "content-type", "accept")
RESPONSE_HEADERS = ("etag", "cache-control", "content-type")
TIMEOUT_SECONDS = 900.0
UNAVAILABLE = "The Atlas service is not running. Run `make up` and try again."

router = APIRouter()


async def forward(request: Request) -> Response:
    settings = request.app.state.settings
    url = settings.atlas_service_url.rstrip("/") + request.url.path
    headers = {name: request.headers[name] for name in REQUEST_HEADERS if name in request.headers}
    headers[SERVICE_HEADER] = settings.atlas_service_token.get_secret_value()
    body = await request.body()
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS) as client:
            upstream = await client.request(
                request.method,
                url,
                params=request.query_params,
                content=body or None,
                headers=headers,
            )
    except httpx.TransportError:
        body_json = envelope("atlas_service_unavailable", UNAVAILABLE)
        return JSONResponse(body_json, status_code=503)
    kept = {name: upstream.headers[name] for name in RESPONSE_HEADERS if name in upstream.headers}
    content = b"" if upstream.status_code == 304 else upstream.content
    return Response(content=content, status_code=upstream.status_code, headers=kept)


router.add_api_route("/snapshot", forward, methods=["GET"])
router.add_api_route("/repos", forward, methods=["GET", "POST"])
router.add_api_route("/repos/{repo_id}", forward, methods=["DELETE"])
router.add_api_route("/browse", forward, methods=["GET"])
router.add_api_route("/refresh", forward, methods=["POST"])
router.add_api_route("/snapshots", forward, methods=["GET"])
router.add_api_route("/snapshots/{snap_id}", forward, methods=["GET"])
