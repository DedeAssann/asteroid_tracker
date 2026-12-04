"""Bounded single-object requests to the documented JPL endpoint."""

from time import monotonic
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import requests

from .jpl_cad import DEFAULT_USER_AGENT
from .provenance import utc_timestamp
from .sbdb_identity import SBDBError

ENDPOINT = "https://ssd-api.jpl.nasa.gov/sbdb.api"
MAX_RESPONSE_BYTES = 1_048_576


def query_for(des):
    return {"des": des, "phys-par": "1", "full-prec": "1"}


def request_metadata(url):
    """Record the actual prepared URL, allowing only the three SBDB inputs."""
    parts = urlsplit(url)
    pairs = [(key, value) for key, value in parse_qsl(parts.query, keep_blank_values=True)
             if key in query_for("")]
    endpoint = urlunsplit((parts.scheme, parts.netloc.rsplit("@", 1)[-1], parts.path, "", ""))
    return {
        "endpoint": endpoint,
        "final_url": endpoint + "?" + urlencode(pairs),
        "parameters": [{"name": key, "value": value} for key, value in pairs],
    }


def request_object(des):
    """Return exact decoded HTTP body bytes, HTTP status, and request metadata."""
    deadline = monotonic() + 30
    try:
        with requests.get(
            ENDPOINT, params=query_for(des), timeout=(5, 10), stream=True,
            allow_redirects=False, headers={"User-Agent": DEFAULT_USER_AGENT},
        ) as response:
            status = response.status_code
            if status not in (200, 300, 404):
                raise SBDBError("http_failure", http_status=status)
            content = bytearray()
            for chunk in response.iter_content(chunk_size=16_384):
                if monotonic() > deadline:
                    raise SBDBError("response_deadline_exceeded")
                if len(content) + len(chunk) > MAX_RESPONSE_BYTES:
                    raise SBDBError("response_too_large")
                content.extend(chunk)
            return bytes(content), status, request_metadata(response.request.url), utc_timestamp()
    except requests.RequestException as error:
        raise SBDBError("network_failure", exception=type(error).__name__) from error
