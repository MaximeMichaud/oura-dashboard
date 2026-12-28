// Streamlit renders the controls before it finishes resizing the open panel.
// A label can move between pointer down and pointer up, even on an idle page.
export async function waitForExpandedContent(content) {
  await content.waitFor();
  const panel = await content.evaluateHandle((el) => el.closest("details"));
  try {
    await content.page().waitForFunction(
      (el) =>
        el.open &&
        el.getAnimations().length === 0 &&
        el.closest('[data-testid="stApp"]').dataset.testScriptState === "notRunning",
      panel,
    );
  } finally {
    await panel.dispose();
  }
}
