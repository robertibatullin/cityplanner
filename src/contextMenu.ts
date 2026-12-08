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
      // Shown on hover (see ui.css): placed then, inside the window.
      host.addEventListener("mouseenter", () => placeSubmenu(host, submenu));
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

/** Gap between a submenu's top and its item's top, px: the menu's padding and border. */
const SUBMENU_OFFSET = 4;

/**
 * Put the submenu beside its item, inside the window: to the right of it,
 * or to the left if there is no room on the right; level with it, or moved
 * up just enough to fit.
 */
function placeSubmenu(host: HTMLElement, submenu: HTMLElement): void {
  const item = host.getBoundingClientRect();
  submenu.style.display = "flex"; // measured shown, whether or not hover shows it yet
  const { width, height } = submenu.getBoundingClientRect();
  submenu.style.display = "";
  const x = item.right + width <= window.innerWidth ? item.right : Math.max(0, item.left - width);
  const y = Math.max(0, Math.min(item.top - SUBMENU_OFFSET, window.innerHeight - height));
  submenu.style.left = `${x - item.left}px`;
  submenu.style.top = `${y - item.top}px`;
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
  menu.style.left = `${fitInWindow(clientX, rect.width, window.innerWidth)}px`;
  menu.style.top = `${fitInWindow(clientY, rect.height, window.innerHeight)}px`;
  return menu;
}

/**
 * Where a menu of this size opening at `at` starts, along one axis of a
 * window this long: at `at` if it fits; else ending at `at` if there is room
 * before it; else moved back just enough to fit, never before 0.
 */
export function fitInWindow(at: number, size: number, length: number): number {
  if (at + size <= length) return at;
  if (at - size >= 0) return at - size;
  return Math.max(0, length - size);
}

document.addEventListener("mousedown", (e) => {
  if (current && !current.contains(e.target as Node)) closeContextMenu();
}, true);

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeContextMenu();
});
