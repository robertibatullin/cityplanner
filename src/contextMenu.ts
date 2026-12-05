/** A minimal popup menu, closed by choosing an item, clicking elsewhere or Esc. */

export interface MenuItem {
  label: string;
  action: () => void;
  /** Shown with a check mark: the current one of several choices. */
  checked?: boolean;
}

let current: HTMLElement | null = null;

export function closeContextMenu(): void {
  current?.remove();
  current = null;
}

export function showContextMenu(clientX: number, clientY: number, items: MenuItem[]): void {
  closeContextMenu();
  const menu = document.createElement("div");
  menu.className = "context-menu";
  for (const item of items) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = item.label;
    if (item.checked) button.classList.add("checked");
    button.addEventListener("click", () => {
      closeContextMenu();
      item.action();
    });
    menu.append(button);
  }
  menu.style.left = `${clientX}px`;
  menu.style.top = `${clientY}px`;
  document.body.append(menu);
  current = menu;

  // Keep the menu inside the window.
  const rect = menu.getBoundingClientRect();
  if (rect.right > window.innerWidth) menu.style.left = `${clientX - rect.width}px`;
  if (rect.bottom > window.innerHeight) menu.style.top = `${clientY - rect.height}px`;
}

document.addEventListener("mousedown", (e) => {
  if (current && !current.contains(e.target as Node)) closeContextMenu();
}, true);

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeContextMenu();
});
