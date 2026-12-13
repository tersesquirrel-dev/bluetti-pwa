/** Small DOM helpers: escaping, dialogs, toasts. */

export function esc(v: unknown): string {
  return String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function $(sel: string, root: ParentNode = document): HTMLElement {
  return root.querySelector(sel) as HTMLElement;
}

export interface DialogButton {
  label: string;
  action?: () => void;
}

/** An M3 alert dialog: title, text, then buttons right-aligned (dismiss first, confirm last). */
export function alertDialog(title: string, text: string, buttons: DialogButton[]) {
  const d = document.getElementById("dialog") as HTMLDialogElement;
  d.innerHTML = `<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="actions">${buttons
    .map((b, i) => `<button class="btn text" data-i="${i}">${esc(b.label)}</button>`)
    .join("")}</div>`;
  d.querySelectorAll<HTMLButtonElement>("button").forEach((btn) => {
    btn.onclick = () => {
      d.close();
      buttons[Number(btn.dataset.i)].action?.();
    };
  });
  if (d.open) d.close();
  d.showModal();
}

export function toast(text: string) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = text;
  document.body.append(t);
  setTimeout(() => t.remove(), 2000);
}

export function switchHtml(id: string, checked: boolean, enabled: boolean, label: string): string {
  return `<span class="switch"><input type="checkbox" role="switch" id="${id}" aria-label="${esc(label)}"${
    checked ? " checked" : ""
  }${enabled ? "" : " disabled"}><span class="track"></span><span class="thumb"></span></span>`;
}
