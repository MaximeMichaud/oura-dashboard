"""Ring, battery, and local profile dashboard."""

from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

from components.charts import line_chart, local_sample_axis
from components.icons import page_icon
from components.metrics import stat_card
from components.theme import GREEN, ORANGE
from data import ring
from data.providers import get_provider

import streamlit as st

st.set_page_config(page_title="Oura - Ring", layout="wide", page_icon=page_icon("circle"))

from components.sidebar import local_calendar_days, render_sidebar, require_collection  # noqa: E402

render_sidebar()
st.title("Ring")
require_collection()

provider = get_provider()
start = st.session_state.get("start_date", date.today() - timedelta(days=30))
end = st.session_state.get("end_date", date.today())

battery = provider.battery_series(start, end)
configs = provider.ring_configurations()
summary = ring.summarize(battery, configs)
timezone_name = st.session_state.get("user_timezone", "UTC")
hardware_labels = {
    "gen1": "Oura Ring 1",
    "gen2": "Oura Ring 2",
    "gen2m": "Oura Ring 2",
    "gen3": "Oura Ring 3",
    "gen4": "Oura Ring 4",
    "or5": "Oura Ring 5",
}

c1, c2, c3, c4 = st.columns(4)
with c1:
    stat_card("Battery", summary.get("latest_level"), unit="%", color=GREEN)
with c2:
    stat_card("Range Minimum", summary.get("minimum_level"), unit="%", color=ORANGE)
with c3:
    st.metric("Hardware", hardware_labels.get(summary.get("hardware_type"), summary.get("hardware_type") or "N/A"))
with c4:
    st.metric("Firmware", summary.get("firmware_version") or "N/A")

if not configs.empty:
    st.caption("Hardware and firmware come from the latest ring configuration, regardless of the dates selected.")

if not battery.empty:
    st.caption(ring.reading_caption(summary, timezone_name))
    fig = line_chart(battery, "timestamp", "level", colors=[GREEN], title="Battery Level", y_label="%", smooth=False)
    local_sample_axis(fig, battery["timestamp"], timezone_name)
    trace = fig.data[0]
    history = ring.charging_history(battery, trace.hovertext)
    trace.update(
        mode="markers",
        marker=dict(color=GREEN, size=4 if len(battery) > 500 else 7, opacity=0.85),
        customdata=history[["Charging", "In charger"]].values.tolist(),
        hovertemplate=(
            "%{hovertext}<br>Battery: %{y}%<br>Charging: %{customdata[0]}"
            "<br>In charger: %{customdata[1]}<extra></extra>"
        ),
    )
    if len(history) == 1:
        fig.update_xaxes(tickmode="array", tickvals=[trace.x[0]], ticktext=[trace.hovertext[0]])
    fig.update_yaxes(range=[0, 100])
    st.plotly_chart(fig, width="stretch")
    samples = st.expander("See battery and charging history", key="battery_history", on_change="rerun")
    if samples.open:
        samples.dataframe(history.iloc[::-1], width="stretch", hide_index=True)
else:
    st.info("No battery readings in the selected range. Try a longer period.")

left, right = st.columns(2)
with left:
    st.subheader("Ring Configurations")
    if configs.empty:
        st.info("No ring configuration available.")
    else:
        if "hardware_type" in configs:
            configs["hardware_type"] = configs["hardware_type"].map(lambda value: hardware_labels.get(value, value))
        if "set_up_at" in configs:
            configs["set_up_at"] = local_calendar_days(configs["set_up_at"], timezone_name)
        configs = configs.rename(
            columns={
                "color": "Color",
                "design": "Design",
                "firmware_version": "Firmware",
                "hardware_type": "Hardware",
                "set_up_at": "Set Up",
                "size": "Size",
            }
        )
        st.dataframe(configs, width="stretch", hide_index=True)

with right:
    st.subheader("Profile")
    profile = provider.personal_profile()
    if not profile:
        st.info("No profile data available.")
    else:
        p1, p2 = st.columns(2)
        p1.metric("Age", profile.get("age") or "N/A")
        height = profile.get("height")
        weight = profile.get("weight")
        # Match PostgreSQL's numeric rounding on the Grafana profile.
        cm = (Decimal(str(height)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP) if height else None
        kg = Decimal(str(weight)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP) if weight else None
        p2.metric("Height", f"{cm} cm" if cm is not None else "N/A")
        p1.metric("Weight", f"{kg} kg" if kg is not None else "N/A")
        p2.metric("Biological Sex", str(profile.get("biological_sex") or "N/A").title())
