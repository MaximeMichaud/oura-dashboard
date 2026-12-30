// Select only the public URL, even when the page also holds private readings.
// Keep it inline so long links wrap at any zoom level.
function manualAddress(url, fr) {
  const value = document.createElement("span");
  value.dir = "ltr";
  value.className = "manual-address";
  value.textContent = url;
  return enableManualCopy(value, fr ? "Adresse publique à copier" : "Public address to copy");
}

// Select exactly one public address or terminal command, without surrounding text.
function enableManualCopy(value, label) {
  value.tabIndex = 0;
  value.setAttribute("role", "textbox");
  value.setAttribute("aria-readonly", "true");
  value.setAttribute("aria-label", label);
  const select = () => window.getSelection()?.selectAllChildren(value);
  value.onfocus = () => {
    if (value.matches(":focus-visible")) select();
  };
  // Clicking selected text again can collapse it after the click handler.
  value.onmousedown = event => {
    if (event.button === 0 && window.getSelection()?.containsNode(value, true)) {
      event.preventDefault();
      value.focus({ preventScroll: true });
    }
  };
  value.onclick = value.ondblclick = select;
  value.onkeydown = event => {
    const all = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a";
    if (all || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      select();
    }
  };
  return value;
}

// Both the viewer and the guides supply a public destination. Never use the
// current location: even a fragment or a local file name can contain private data.
const publicLinks = ({ copy, share, status, address, copied, unavailable }) => {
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
      const visible = bottom > 0 && top < innerHeight && Math.abs(top - initialTop) < 1;
      const current = status.querySelector(".manual-address");
      if (url && current?.textContent === url) {
        // A second refusal can arrive while the reader is selecting the link.
        // Updating the instruction must not remove the selected text node.
        if (status.firstChild.data !== text) status.firstChild.data = text;
        const active = document.activeElement;
        const selection = window.getSelection();
        if (visible && (active === button || active === document.body) && selection?.isCollapsed) {
          selection.selectAllChildren(current);
        }
      } else {
        status.textContent = text;
        if (url) status.append(" · ", manualAddress(url, document.documentElement.lang === "fr"));
      }
      // Keep the answer visible at the foot of a small screen. A permission
      // prompt may finish after the reader has already scrolled elsewhere.
      if (visible) {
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
      return announce(document.documentElement.lang === "fr"
        ? "Lien non copié. Sélectionnez et copiez cette adresse"
        : "Link not copied. Select and copy this address", url);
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
