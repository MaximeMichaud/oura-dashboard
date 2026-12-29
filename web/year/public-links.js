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

  const feedback = (button) => {
    const id = ++sequence;
    const initialTop = button.getBoundingClientRect().top;
    return (text, url) => {
      if (id !== sequence) return;
      const { top, bottom } = button.getBoundingClientRect();
      status.textContent = text;
      if (url) {
        // Let readers select just the address, without the surrounding instructions.
        const value = document.createElement("span");
        value.dir = "ltr";
        value.className = "manual-address";
        value.textContent = url;
        // Firefox can select the separator on a second click at a line break.
        value.ondblclick = () => window.getSelection()?.selectAllChildren(value);
        status.append(text ? " · " : "", value);
      }
      // Keep the answer visible at the foot of a small screen. A permission
      // prompt may finish after the reader has already scrolled elsewhere.
      if (bottom > 0 && top < innerHeight && Math.abs(top - initialTop) < 1) {
        status.scrollIntoView({ block: "nearest" });
      }
    };
  };

  copy.onclick = async () => {
    const announce = feedback(copy);
    const url = address();
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      return announce(fallback(), url);
    }
    announce(copied());
  };
  if (share) share.onclick = async () => {
    if (share.hidden || share.disabled) return;
    const url = address();
    status.textContent = "";
    const announce = feedback(share);
    share.disabled = true;
    try {
      // The OS may resolve the promise when the menu opens. No delivery claim.
      await navigator.share({ url });
    } catch (error) {
      if (error?.name !== "AbortError") announce(unavailable(), url);
    } finally {
      share.disabled = false;
    }
  };
  window.addEventListener("pageshow", refresh);
  refresh();
  return refresh;
};
