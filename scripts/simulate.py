"""Send one reading per simulated sensor each minute through Nginx."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import random
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import uuid4


def local_config():
    path = Path(__file__).resolve().parents[1] / ".env"
    if not path.exists():
        return {}
    return {
        key.strip(): value.strip().strip("'\"")
        for key, value in (line.split("=", 1) for line in path.read_text().splitlines()
                           if "=" in line and not line.lstrip().startswith("#"))
    }


def readings():
    for prefix, kind, count in (("T", "temperature", 18), ("H", "humidity", 16), ("O", "occupancy", 16)):
        for number in range(1, count + 1):
            if kind == "temperature":
                value = round(random.uniform(28, 31) if number == 17 else random.uniform(20, 25), 1)
            elif kind == "humidity":
                value = round(random.uniform(35, 58), 1)
            else:
                value = random.randint(0, 30)
            yield {
                "reading_id": str(uuid4()), "sensor_id": f"{prefix}-{number:02}",
                "type": kind, "value": value, "recorded_at": datetime.now(timezone.utc).isoformat(),
            }


def send(url, key, reading):
    request = Request(url, data=json.dumps(reading).encode(), method="POST",
                      headers={"Content-Type": "application/json", "X-Sensor-Key": key})
    for attempt in range(3):
        try:
            with urlopen(request, timeout=3) as response:
                return response.status in (200, 201)
        except HTTPError as error:
            status = error.code
            error.close()
            if status < 500 and status != 429:
                print(f"{reading['sensor_id']}: rejected with HTTP {status}", flush=True)
                return False
        except (URLError, TimeoutError):
            pass
        if attempt < 2:
            time.sleep(2 ** attempt)
    print(f"{reading['sensor_id']}: failed after three attempts", flush=True)
    return False


def main():
    config = local_config()
    parser = argparse.ArgumentParser(description=__doc__)
    port = os.getenv("FRONTEND_PORT", config.get("FRONTEND_PORT", "8080"))
    parser.add_argument("--url", default=f"http://localhost:{port}")
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()
    key = os.getenv("SENSOR_API_KEY", config.get("SENSOR_API_KEY", ""))
    if not key:
        parser.error("Set SENSOR_API_KEY in .env")
    while True:
        start = time.monotonic()
        count = sum(send(args.url.rstrip("/") + "/api/readings", key, reading) for reading in readings())
        print(f"Accepted {count}/50 readings", flush=True)
        if args.once:
            return 0 if count == 50 else 1
        time.sleep(max(0, 60 - (time.monotonic() - start)))


if __name__ == "__main__":
    raise SystemExit(main())
