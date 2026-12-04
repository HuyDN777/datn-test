"""Exercise the checked-in proxy configuration with disposable Nginx containers."""

from http.client import HTTPConnection
from pathlib import Path
import subprocess
import tempfile
import time
from uuid import uuid4


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True).strip()


def fetch(port, path, headers=None):
    with HTTPConnectionContext("127.0.0.1", port, timeout=5) as connection:
        connection.request("GET", path, headers=headers or {})
        response = connection.getresponse()
        return response.status, response.getheaders(), response.read()


class HTTPConnectionContext(HTTPConnection):
    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()


def header(response, key):
    return [value for name, value in response[1] if name.lower() == key.lower()]


def start_edge(name, network, config):
    docker("run", "-d", "--pull", "never", "--name", name, "--network", network,
           "-p", "127.0.0.1::80", "-v", f"{config}:/etc/nginx/nginx.conf:ro", "nginx:alpine")
    docker("exec", name, "nginx", "-t")
    return wait_for_edge(name)


def wait_for_edge(name):
    port = int(docker("port", name, "80/tcp").rsplit(":", 1)[1])
    for _ in range(30):
        try:
            if fetch(port, "/health")[0] == 200:
                return port
        except OSError:
            pass
        time.sleep(0.2)
    raise AssertionError("Fixture proxy did not become healthy")


def cache(port, path, expected, headers=None):
    response = fetch(port, path, headers)
    assert header(response, "X-Cache-Status") == [expected], response
    return response


def main():
    name = "finora-media-cache-" + uuid4().hex[:10]
    origin = name + "-origin"
    config = Path(__file__).resolve().parents[1] / "nginx" / "nginx.conf"
    docker("network", "create", name)
    try:
        with tempfile.TemporaryDirectory() as folder:
            fixture = Path(folder) / "default.conf"
            fixture.write_text("""
server {
    listen 8080;
    location = /uploads/avatars/short.jpg {
        add_header Cache-Control "public, max-age=1";
        return 200 'short fixture';
    }
    location /uploads/avatars/ {
        add_header Cache-Control "public, max-age=180";
        add_header ETag 'W/"fixture"';
        return 200 'avatar fixture';
    }
    location /uploads/receipts/ {
        add_header Cache-Control "no-store" always;
        if ($arg_signature != fixture_signature) { return 403; }
        return 200 'private receipt';
    }
    location /api/v1/groups/sample/messages/attachments/ {
        add_header Cache-Control "private, no-store" always;
        if ($arg_signature != fixture_signature) { return 404; }
        return 200 'private chat';
    }
}
""", encoding="utf-8")
            docker("run", "-d", "--pull", "never", "--name", origin, "--network", name,
                   "--network-alias", "backend", "--network-alias", "frontend-web",
                   "-v", f"{fixture}:/etc/nginx/conf.d/default.conf:ro", "nginx:alpine",
                   "sh", "-c", "nginx && exec sleep 3600")
            port = start_edge(name, name, config)
            avatar = "/uploads/avatars/avatar-fixture.jpg"
            first = cache(port, avatar, "MISS")
            assert header(first, "Cache-Control") == ["public, max-age=31536000, immutable"]
            assert first[0] == 200
            cache(port, avatar, "HIT")
            cache(port, avatar, "BYPASS", {"Authorization": "Bearer fixture_only"})
            cache(port, avatar + "?v=2", "MISS")
            cache(port, "/uploads/avatars/short.jpg", "MISS")
            time.sleep(2.1)
            cache(port, "/uploads/avatars/short.jpg", "EXPIRED")
            for path, denied in [("/uploads/receipts/sample.jpg", 403),
                                 ("/api/v1/groups/sample/messages/attachments/sample", 404)]:
                for _ in range(2):
                    response = fetch(port, path + "?signature=fixture_signature")
                    assert response[0] == 200
                    assert header(response, "Cache-Control") == ["private, no-store"]
                    assert not header(response, "X-Cache-Status")
                assert fetch(port, path)[0] == denied
            logs = docker("logs", name)
            assert "route=receipt status=200 cache=-" in logs
            assert "route=chat_attachment status=200 cache=-" in logs
            assert "avatar-fixture" not in logs and "fixture_signature" not in logs
            docker("restart", name)
            port = wait_for_edge(name)
            cache(port, avatar, "HIT")
            docker("rm", "-f", name)
            port = start_edge(name, name, config)
            cache(port, avatar, "MISS")
            docker("rm", "-f", name)
            quick_eviction = Path(folder) / "nginx-quick-eviction.conf"
            quick_eviction.write_text(config.read_text(encoding="utf-8").replace("inactive=30d", "inactive=2s"),
                                      encoding="utf-8")
            port = start_edge(name, name, quick_eviction)
            cache(port, avatar, "MISS")
            cache(port, avatar, "HIT")
            for _ in range(20):
                time.sleep(1)
                if not docker("exec", name, "find", "/var/cache/nginx/uploads", "-type", "f"):
                    break
            else:
                raise AssertionError("The cache manager did not evict the inactive fixture")
            cache(port, avatar, "MISS")
            docker("exec", origin, "nginx", "-s", "stop")
            for path in ["/uploads/receipts/sample.jpg", "/api/v1/groups/sample/messages/attachments/sample"]:
                response = fetch(port, path + "?signature=fixture_signature")
                assert response[0] == 502 and header(response, "Cache-Control") == ["private, no-store"]
            logs = docker("logs", name)
            assert "route=receipt status=502 " in logs and "route=chat_attachment status=502 " in logs
            assert "fixture_signature" not in logs
    finally:
        subprocess.run(["docker", "rm", "-f", name, origin], capture_output=True)
        docker("network", "rm", name)
    print("Nginx fixture passed: MISS/HIT/BYPASS/EXPIRED, inactive eviction, no-store, logs, restart/recreate")


if __name__ == "__main__":
    main()
