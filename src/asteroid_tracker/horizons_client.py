"""Bounded HTTP transport for the official JPL Horizons API."""

from time import monotonic

import requests

from .horizons_request import (
    ENDPOINT, MAX_RESPONSE_BYTES, HorizonsError, query_for, request_metadata,
)
from .jpl_cad import DEFAULT_USER_AGENT
from .provenance import utc_timestamp


def request_vectors(configuration):
    """Return exact HTTP bytes, status, prepared request metadata and UTC time."""
    deadline = monotonic() + 45
    try:
        with requests.get(
            ENDPOINT, params=query_for(configuration), timeout=(5, 20), stream=True,
            allow_redirects=False, headers={"User-Agent": DEFAULT_USER_AGENT},
        ) as response:
            if response.status_code != 200:
                raise HorizonsError("http_failure", http_status=response.status_code)
            content = bytearray()
            for chunk in response.iter_content(chunk_size=16_384):
                if monotonic() > deadline:
                    raise HorizonsError("response_deadline_exceeded")
                if len(content) + len(chunk) > MAX_RESPONSE_BYTES:
                    raise HorizonsError("response_too_large")
                content.extend(chunk)
            metadata = request_metadata(response.request.url)
            return bytes(content), response.status_code, metadata, utc_timestamp()
    except requests.RequestException as error:
        raise HorizonsError("network_failure", exception=type(error).__name__) from error
