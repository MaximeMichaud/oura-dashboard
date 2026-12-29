"""External Grafana imports must not depend on the bundled data source UID."""

import json
import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).parents[1] / "scripts/export_grafana.py"


def generate(folder, **options):
    return subprocess.run(
        [sys.executable, "-I", str(SCRIPT), str(folder)],
        cwd=folder.parent,
        capture_output=True,
        text=True,
        **options,
    )


def test_portable_dashboards_only_replace_the_oura_source(dashboard_files, tmp_path):
    folder = tmp_path / "My dashboards"
    (tmp_path / ".env").write_text("GRAFANA_DB_PASSWORD=must-never-appear")
    result = generate(folder, check=True)
    assert "must-never-appear" not in result.stdout + result.stderr
    assert sorted(p.name for p in folder.iterdir()) == [p.name for p in dashboard_files]
    for source in dashboard_files:
        exported = json.loads((folder / source.name).read_text(encoding="utf-8"))
        (prompt,) = exported.pop("__inputs")
        assert prompt["type"] == "datasource"
        assert prompt["pluginId"] == "grafana-postgresql-datasource"
        slot = "${" + prompt["name"] + "}"
        data = json.dumps(exported)
        assert slot in data and "oura-pg" not in data
        # Resolve the import as the bundled instance would. Check queries, annotations,
        # dashboard links and variable data sources as well as panel-level references.
        assert json.loads(data.replace(slot, "oura-pg")) == json.loads(source.read_text(encoding="utf-8"))


def test_preserve_changes_in_an_existing_directory(tmp_path):
    folder = tmp_path / "dashboards"
    folder.mkdir()
    saved = folder / "01-overview.json"
    saved.write_text("my changes")
    result = generate(folder)
    assert result.returncode != 0
    assert "new directory" in result.stderr
    assert list(folder.iterdir()) == [saved]
    assert saved.read_text() == "my changes"
