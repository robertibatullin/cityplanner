/**
 * A minimal popup menu, closed by choosing an item, clicking elsewhere or Esc.
 * Serves both right-click menus and the menus of the menu bar.
 */

export interface MenuItem {
  label: string;
  /** Runs when the item is chosen. An item with a submenu needs none. */
  action?: () => void;
  /** Shown to the right on hover. */
  submenu?: MenuItem[];
  /** Shown with a check mark: the current one of several choices. */
  checked?: boolean;
  disabled?: boolean;
  /** Hotkey shown at the right, e.g. "Ctrl+S". */
  shortcut?: string;
}

let current: HTMLElement | null = null;

export function closeContextMenu(): void {
  current?.remove();
  current = null;
}

function buildMenu(items: MenuItem[]): HTMLElement {
  const menu = document.createElement("div");
  menu.className = "context-menu";
  for (const item of items) {
    const button = document.createElement("button");
    button.type = "button";
    button.disabled = Boolean(item.disabled);
    const label = document.createElement("span");
    label.textContent = item.label;
    button.append(label);
    if (item.shortcut) {
      const shortcut = document.createElement("span");
      shortcut.className = "shortcut";
      shortcut.textContent = item.shortcut;
      button.append(shortcut);
    }
    if (item.checked) button.classList.add("checked");
    if (item.submenu) {
      button.classList.add("has-submenu");
      const host = document.createElement("div");
      host.className = "submenu-host";
      const submenu = buildMenu(item.submenu);
      submenu.classList.add("submenu");
      host.append(button, submenu);
      menu.append(host);
    } else {
      button.addEventListener("click", () => {
        closeContextMenu();
        item.action?.();
      });
      menu.append(button);
    }
  }
  return menu;
}

/** Show the menu at the given window point and return it. */
export function showContextMenu(clientX: number, clientY: number, items: MenuItem[]): HTMLElement {
  closeContextMenu();
  const menu = buildMenu(items);
  menu.style.left = `${clientX}px`;
  menu.style.top = `${clientY}px`;
  document.body.append(menu);
  current = menu;

  // Keep the menu inside the window.
  const rect = menu.getBoundingClientRect();
  if (rect.right > window.innerWidth) menu.style.left = `${clientX - rect.width}px`;
  if (rect.bottom > window.innerHeight) menu.style.top = `${clientY - rect.height}px`;
  return menu;
}

document.addEventListener("mousedown", (e) => {
  if (current && !current.contains(e.target as Node)) closeContextMenu();
}, true);

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeContextMenu();
});
