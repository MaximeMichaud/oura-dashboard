// Both the viewer and the guides supply a public destination. Never use the
// current location: even a fragment or a local file name can contain private data.
const publicLinks = ({ copy, share, status, address, copied, fallback, unavailable }) => {
  let sequence = 0;
  const refresh = () => {
    sequence++;
    status.textContent = "";
    copy.hidden = false;
    if (!share) return;
    share.hidden = true;
    if (window.isSecureContext && typeof navigator.share === "function") {
      try {
        share.hidden = !!navigator.canShare && !navigator.canShare({ url: address() });
      } catch {
        // Copying and manually selecting the address remain available.
      }
    }
  };

  copy.onclick = async () => {
    const id = ++sequence;
    const url = address();
    try {
      await navigator.clipboard.writeText(url);
      if (id === sequence) status.textContent = copied();
    } catch {
      if (id === sequence) status.textContent = fallback(url);
    }
  };
  if (share) share.onclick = async () => {
    if (share.hidden || share.disabled) return;
    const id = ++sequence;
    const url = address();
    status.textContent = "";
    share.disabled = true;
    try {
      // The OS may resolve the promise when the menu opens. No delivery claim.
      await navigator.share({ url });
    } catch (error) {
      if (id === sequence && error?.name !== "AbortError") status.textContent = unavailable(url);
    } finally {
      share.disabled = false;
    }
  };
  window.addEventListener("pageshow", refresh);
  refresh();
  return refresh;
};
