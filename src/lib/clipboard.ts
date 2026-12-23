/**
 * Iframe-safe and mobile-safe clipboard copy helper.
 *
 * In embedded iframes (such as preview environments), `navigator.clipboard.writeText`
 * is frequently blocked by Permissions-Policy. Calling `document.execCommand('copy')`
 * synchronously inside the click gesture avoids losing user activation when the async
 * Clipboard API rejects, and falls back to `navigator.clipboard.writeText` if needed.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  // 1. Synchronous textarea + execCommand('copy') works reliably inside iframes & mobile browsers
  if (typeof document !== 'undefined' && document.body) {
    const previousActive = document.activeElement as HTMLElement | null;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('aria-hidden', 'true');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '0';
    textarea.style.width = '2em';
    textarea.style.height = '2em';
    textarea.style.padding = '0';
    textarea.style.border = 'none';
    textarea.style.outline = 'none';
    textarea.style.boxShadow = 'none';
    textarea.style.background = 'transparent';
    textarea.style.opacity = '0';
    textarea.style.fontSize = '16px'; // Prevent iOS Safari zoom on focus

    document.body.appendChild(textarea);

    try {
      textarea.focus({ preventScroll: true });
      textarea.select();
      textarea.setSelectionRange(0, text.length);

      const ok = document.execCommand('copy');
      if (ok) {
        return true;
      }
    } catch {
      // Fall through to navigator.clipboard
    } finally {
      document.body.removeChild(textarea);
      if (previousActive && typeof previousActive.focus === 'function') {
        try {
          previousActive.focus({ preventScroll: true });
        } catch {
          // Ignore focus restore errors
        }
      }
    }
  }

  // 2. Fallback to modern Clipboard API when allowed by permissions policy
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  return false;
}
