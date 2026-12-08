import { afterEach, describe, expect, it, vi } from "vitest";
import { closeContextMenu, fitInWindow, showContextMenu } from "../src/contextMenu";

afterEach(() => {
  closeContextMenu();
  vi.restoreAllMocks();
});

describe("submenu placement", () => {
  /** Element boxes stubbed: jsdom lays nothing out. */
  function stubBoxes(item: DOMRect, submenu: DOMRect): void {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("submenu") ? submenu : item;
    });
  }

  function openSubmenu(): HTMLElement {
    const menu = showContextMenu(0, 0, [{ label: "Water", submenu: [{ label: "Sea" }] }]);
    menu.querySelector(".submenu-host")!.dispatchEvent(new MouseEvent("mouseenter"));
    return menu.querySelector<HTMLElement>(".submenu")!;
  }

  it("opens beside its item, moved up and to the left as far as needed to fit the window", () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1000);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(600);
    stubBoxes(new DOMRect(100, 200, 150, 30), new DOMRect(0, 0, 120, 200));
    expect([openSubmenu().style.left, openSubmenu().style.top]).toEqual(["150px", "-4px"]);
    // An item near the bottom right: the submenu ends at the window's bottom, left of the item.
    stubBoxes(new DOMRect(800, 500, 150, 30), new DOMRect(0, 0, 120, 200));
    const submenu = openSubmenu();
    expect([submenu.style.left, submenu.style.top]).toEqual(["-120px", "-100px"]);
  });
});

describe("menu placement", () => {
  it("opens at the point if it fits, else ends there if there is room, else fits the window", () => {
    expect(fitInWindow(100, 300, 800)).toBe(100);
    expect(fitInWindow(700, 300, 800)).toBe(400); // a right-click near the bottom: above it
    // A menu bar menu taller than the room below: moved up only as far as needed.
    expect(fitInWindow(30, 600, 500)).toBe(0);
    expect(fitInWindow(150, 600, 700)).toBe(100);
  });
});
