"""The pages inside Docker, k3s and PostgreSQL: what they say when something stopped, failed or is unknown."""

from __future__ import annotations

import asyncio

import httpx
import pytest

from app import inside


@pytest.fixture
def prometheus(monkeypatch):
    """Answers by the metric a query names. A test changes the rows before it asks."""
    rows: dict[str, list[tuple[dict, float]]] = {}

    def answer(request: httpx.Request) -> httpx.Response:
        query = request.url.params["query"]
        found = next((rows[name] for name in rows if name in query), [])
        result = [{"metric": metric, "value": [0, str(value)]} for metric, value in found]
        return httpx.Response(200, json={"data": {"result": result}})

    client = httpx.AsyncClient
    monkeypatch.setattr(
        inside.httpx, "AsyncClient", lambda: client(transport=httpx.MockTransport(answer))
    )
    return rows


def containers() -> dict[str, inside.Container]:
    return {c.title: c for c in asyncio.run(inside.get_containers())}


def test_a_stopped_container_stays_on_the_page(prometheus):
    prometheus["container_last_seen"] = [({"name": "mlflow-mlflow-1"}, 1), ({"name": "new-1"}, 1)]
    prometheus["container_memory_working_set_bytes"] = [({"name": "mlflow-mlflow-1"}, 2e9)]
    found = containers()
    assert found["MLflow"].running and found["MLflow"].memory_bytes == 2e9
    assert found["PostgreSQL"].running is False
    # One the page does not know is shown under its own name, after the others.
    assert list(found)[-1] == "new-1"


def test_without_cadvisor_nothing_is_called_stopped(prometheus):
    assert {c.running for c in containers().values()} == {None}


def app(name: str, space: str, health: str = "Healthy", sync: str = "Synced"):
    return (
        {"name": name, "dest_namespace": space, "health_status": health, "sync_status": sync},
        1,
    )


def pod(space: str, name: str):
    return {"namespace": space, "pod": name}, 1


def test_pods_are_counted_for_the_application_they_belong_to(prometheus):
    prometheus["argocd_app_info"] = [
        app("homelab", "argocd"),
        app("argocd", "argocd"),
        app("traefik", "kube-system"),
        app("nexus", "nexus", "Degraded", "OutOfSync"),
    ]
    prometheus["kube_pod_status_phase"] = [
        pod("argocd", "argocd-server-1"),
        pod("argocd", "argocd-redis-1"),
        pod("kube-system", "traefik-1"),
        pod("kube-system", "coredns-1"),
        pod("nexus", "backend-1"),
        pod("nexus", "frontend-1"),
    ]
    cluster = asyncio.run(inside.get_cluster())
    assert cluster.pods == 6
    assert {a.name: a.pods for a in cluster.apps} == {
        "nexus": 2,
        "argocd": 2,
        "homelab": 0,
        "traefik": 1,
    }
    assert (cluster.apps[0].health, cluster.apps[0].synced) == ("Degraded", False)


@pytest.mark.parametrize(
    ("active", "paused", "last", "success", "state"),
    [
        (0, 0, 100, 160, "succeeded"),
        (0, 0, 100, 40, "failed"),
        (0, 0, 100, None, "failed"),
        (1, 0, 100, 40, "running"),
        (0, 0, None, None, "waiting"),
        (0, 1, 100, 160, "paused"),
        # A pause does not hide that the last run failed.
        (0, 1, 100, 40, "failed"),
    ],
)
def test_the_state_of_a_job(active, paused, last, success, state):
    assert inside._job_state(active, paused, last, success) == state


def test_jobs_are_in_the_order_they_run(prometheus):
    prometheus["argocd_app_info"] = [app("bankml", "bankml")]
    prometheus["kube_cronjob_spec_suspend"] = [
        ({"namespace": "bankml", "cronjob": "drift-credit"}, 0),
        ({"namespace": "bankml", "cronjob": "replay-credit"}, 0),
    ]
    # The first already ran today, so its next run is a day later.
    prometheus["kube_cronjob_next_schedule_time"] = [
        ({"namespace": "bankml", "cronjob": "drift-credit"}, 6 * 3600),
        ({"namespace": "bankml", "cronjob": "replay-credit"}, 86400 + 5 * 3600),
    ]
    cluster = asyncio.run(inside.get_cluster())
    assert [job.name for job in cluster.jobs] == ["replay-credit", "drift-credit"]


def everything_in(prometheus, *spaces: str):
    prometheus["kube_pod_status_phase"] = [pod(space, f"{space}-1") for space in spaces]
    prometheus["kube_cronjob_spec_suspend"] = [
        ({"namespace": space, "cronjob": f"{space}-job"}, 0) for space in spaces
    ]
    prometheus["kube_persistentvolumeclaim"] = [
        ({"namespace": space, "persistentvolumeclaim": f"{space}-data"}, 1) for space in spaces
    ]


def test_only_what_argo_cd_manages_is_shown(prometheus):
    prometheus["argocd_app_info"] = [app("nexus", "nexus")]
    everything_in(prometheus, "nexus", "other")
    cluster = asyncio.run(inside.get_cluster())
    assert cluster.pods == 1
    assert [job.name for job in cluster.jobs] == ["nexus-job"]
    assert [volume.name for volume in cluster.volumes] == ["nexus-data"]


def test_without_argo_cd_nothing_is_counted(prometheus):
    everything_in(prometheus, "nexus", "other")
    cluster = asyncio.run(inside.get_cluster())
    assert (cluster.pods, cluster.jobs, cluster.volumes) == (None, [], [])


def test_the_size_of_the_database_is_divided_with_nothing_left_out(prometheus):
    prometheus["pg_database_size_bytes"] = [({}, 100)]
    prometheus["pg_settings_server_version_num"] = [({}, 160011)]
    prometheus["pg_stat_user_tables"] = [
        ({"relname": "latest_metrics"}, 20),
        ({"relname": "logged_model_metrics"}, 5),
        ({"relname": "logged_model_params"}, 4),
        ({"relname": "experiment_tags"}, 3),
        ({"relname": "webhooks"}, 2),
    ]
    database = asyncio.run(inside.get_database())
    assert database.version == "16.11"
    assert {part.name: part.size_bytes for part in database.parts} == {
        "results": 25,
        "runs": 3,
        "models": 4,
        "other": 2,
        "postgres": 66,
    }


def test_without_its_exporter_the_database_is_not_measured(prometheus):
    prometheus["backup_last_success"] = [({}, 1000)]
    database = asyncio.run(inside.get_database())
    assert (database.size_bytes, database.connections, database.parts) == (None, None, [])
    # The copy is reported by the backup itself.
    assert database.last_copy_at == 1000
