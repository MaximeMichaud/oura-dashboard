"""Check Git and Docker's handling of example personal files in isolated folders."""

import os
import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PERSONAL = (
    ".env",
    "sleepmodel.csv",
    "dailysleep.csv",
    "dailyactivity.csv",
    "dailyreadiness.csv",
    "workout.csv",
    "App Data/SLEEPMODEL.CSV",
    "sleepmodel (1).csv",
    "oura-nights (1).xlsx",
    "My nights.XLSX",
    "Export (1).ZIP",
    "export (2).xml",
    "sitemap.xml",
    "streamlit/year/export.xml",
    "apple_health_export/exportar.xml",
    "DI_CONNECT/DI-Connect-Wellness/summary.json",
    "extracted/DI-Connect-Wellness/measurements.json",
    "sleepData.json",
    "2026-01-01_2026-04-01_profile_sleepData.json",
    "2026-01-01_2026-04-01_profile_SLEEPDATA (1).JSON",
    "oura-sleep-details (1).png",
    "oura-sleep-2026.html",
    "manual-sleep-2026-20261228T184105132Z.html",
    "manual-sleep-2026-2027-20270103T123456789Z (1).html",
    "oura-spo2 (1).json",
)
INDEXNOW_FILE = "year/af4db4552a1645a692cbd7e9d28617b6.txt"
WEB_GUIDES = (
    INDEXNOW_FILE,
    "year/oura-export/index.html",
    "year/oura-export-files/index.html",
    "year/fr/fichiers-export-oura/index.html",
    "year/fr/export-oura/index.html",
    "year/oura-vs-apple-watch/index.html",
    "year/fr/oura-et-apple-watch/index.html",
    "year/oura-on-the-web/index.html",
    "year/fr/oura-sur-ordinateur/index.html",
    "year/oura-without-subscription/index.html",
    "year/fr/oura-sans-abonnement/index.html",
    "year/oura-year-in-review/index.html",
    "year/fr/bilan-annuel-oura/index.html",
    "year/oura-sleep-stages/index.html",
    "year/fr/phases-sommeil-oura/index.html",
    "year/oura-steps/index.html",
    "year/fr/pas-oura/index.html",
    "year/oura-vs-garmin/index.html",
    "year/fr/oura-et-garmin/index.html",
    "year/apple-health-sleep-csv/index.html",
    "year/fr/sommeil-apple-sante-csv/index.html",
    "year/oura-sleep-goal/index.html",
    "year/fr/objectif-sommeil-oura/index.html",
    "year/oura-heart-rate-csv/index.html",
    "year/fr/frequence-cardiaque-oura-csv/index.html",
    "year/oura-tags/index.html",
    "year/fr/tags-oura/index.html",
    "year/self-host-oura-dashboard/index.html",
    "year/fr/heberger-oura-dashboard/index.html",
    "year/sitemap.xml",
    "year/oura-export/preview.png",
    "year/oura-export-files/preview.png",
    "year/fr/fichiers-export-oura/preview.png",
    "year/fr/export-oura/preview.png",
    "year/oura-vs-apple-watch/preview.png",
    "year/fr/oura-et-apple-watch/preview.png",
    "year/oura-on-the-web/preview.png",
    "year/fr/oura-sur-ordinateur/preview.png",
    "year/oura-without-subscription/preview.png",
    "year/fr/oura-sans-abonnement/preview.png",
    "year/oura-year-in-review/preview.png",
    "year/fr/bilan-annuel-oura/preview.png",
    "year/oura-sleep-stages/preview.png",
    "year/fr/phases-sommeil-oura/preview.png",
    "year/oura-steps/preview.png",
    "year/fr/pas-oura/preview.png",
    "year/oura-vs-garmin/preview.png",
    "year/fr/oura-et-garmin/preview.png",
    "year/apple-health-sleep-csv/preview.png",
    "year/fr/sommeil-apple-sante-csv/preview.png",
    "year/oura-sleep-goal/preview.png",
    "year/fr/objectif-sommeil-oura/preview.png",
    "year/oura-heart-rate-csv/preview.png",
    "year/fr/frequence-cardiaque-oura-csv/preview.png",
    "year/oura-tags/preview.png",
    "year/fr/tags-oura/preview.png",
    "year/self-host-oura-dashboard/preview.png",
    "year/fr/heberger-oura-dashboard/preview.png",
)
APP_FILES = {
    "streamlit": (
        "LICENSE",
        "requirements.txt",
        "app.py",
        "oura_local.py",
        ".streamlit/config.toml",
        "components/chart.py",
        "data/reader.py",
        "pages/2_Sleep.py",
        "year/index.html",
        "year/preview.png",
        "year/.nojekyll",
    ),
    "ingestion": ("LICENSE", "requirements.txt", "oura_ingest/cli.py", "oura_ingest/endpoints/sleep.py"),
}


def check_git(folder):
    shutil.copyfile(ROOT / ".gitignore", folder / ".gitignore")
    subprocess.run(["git", "init", "--quiet", "--template="], cwd=folder, check=True)
    public = [".env.example", "docs/images/sleep-year.png", "streamlit/year/index.html"]
    public.extend("streamlit/" + name for name in WEB_GUIDES)
    expected = {*PERSONAL, *("downloads/" + name for name in PERSONAL)}
    result = subprocess.run(
        ["git", "-c", f"core.excludesfile={os.devnull}", "check-ignore", "--stdin", "-z"],
        input="\0".join([*sorted(expected), *public]) + "\0",
        text=True,
        cwd=folder,
        capture_output=True,
        check=True,
    )
    ignored = set(result.stdout.rstrip("\0").split("\0"))
    assert ignored == expected, f"Unexpected Git exclusions: {ignored ^ expected}"


def check_build(folder, service, expected):
    context = folder / service
    output = folder / (service + "-files")
    context.mkdir()
    shutil.copyfile(ROOT / service / ".dockerignore", context / ".dockerignore")
    # A synthetic context lets us inspect exactly what COPY can see without reading
    # any untracked files or building an image that might contain private data.
    paths = [*expected, *PERSONAL, "unrelated.txt", "cache/data.bin"]
    if service == "streamlit":
        paths.extend(WEB_GUIDES)
    for directory in {Path(path).parent for path in expected}:
        paths.extend(directory / name for name in PERSONAL)
    for name in paths:
        path = context / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("fixture\n")
    subprocess.run(
        [
            "docker",
            "buildx",
            "build",
            "--network",
            "none",
            "--output",
            f"type=local,dest={output}",
            "--file",
            "-",
            str(context),
        ],
        input="FROM scratch\nCOPY . /\n",
        text=True,
        check=True,
    )
    copied = {path.relative_to(output).as_posix() for path in output.rglob("*") if path.is_file()}
    assert copied == set(expected), f"Unexpected build inputs for {service}: {copied ^ set(expected)}"


if __name__ == "__main__":
    proof = ROOT / "streamlit" / INDEXNOW_FILE
    assert proof.read_bytes() == proof.stem.encode("ascii"), "IndexNow ownership file must match its name"
    with tempfile.TemporaryDirectory() as tmp:
        check_git(Path(tmp))
        for service, expected in APP_FILES.items():
            # Docker builds have separate contexts. Both must ship the project notice.
            assert (ROOT / service / "LICENSE").read_bytes() == (ROOT / "LICENSE").read_bytes()
            check_build(Path(tmp), service, expected)
    print("Git exclusions and Docker build inputs verified with synthetic files.")
