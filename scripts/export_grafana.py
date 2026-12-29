"""Prepare importable dashboards for a separate Grafana instance, without opening a database."""

import argparse
import json
from pathlib import Path

DASHBOARDS = Path(__file__).resolve().parents[1] / "grafana/provisioning/dashboards-json"
SOURCE = {
    "name": "DS_OURA",
    "label": "Oura PostgreSQL",
    "type": "datasource",
    "pluginId": "grafana-postgresql-datasource",
    "pluginName": "PostgreSQL",
}


def use_selected_source(obj):
    # Grafana can store the source on a panel, a query or a dashboard variable.
    source = obj.get("datasource")
    if isinstance(source, dict) and source.get("uid") == "oura-pg":
        if source.get("type") != SOURCE["pluginId"]:
            raise ValueError("Expected the Oura data source to use PostgreSQL.")
        source["uid"] = "${" + SOURCE["name"] + "}"
    return obj


def portable(path):
    dashboard = json.loads(path.read_text(encoding="utf-8"), object_hook=use_selected_source)
    dashboard["__inputs"] = [SOURCE]
    return json.dumps(dashboard, indent=2, ensure_ascii=False) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="new directory for the dashboard JSON files")
    args = parser.parse_args()
    try:
        files = {p.name: portable(p) for p in sorted(DASHBOARDS.glob("[0-9][0-9]-*.json"))}
        if not files:
            parser.error("Run this script from a checkout that includes the Grafana dashboards.")
        args.output.mkdir()
        for name, content in files.items():
            with (args.output / name).open("x", encoding="utf-8") as file:
                file.write(content)
    except FileExistsError:
        parser.error("Choose a new directory. Existing files will not be replaced.")
    except (OSError, ValueError) as exc:
        parser.error(str(exc))

    print(f"Wrote {len(files)} dashboards to {args.output}.")
    print("In Grafana, choose Dashboards > New > Import dashboard and select your Oura PostgreSQL data source.")


if __name__ == "__main__":
    main()
