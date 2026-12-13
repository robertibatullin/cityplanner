import { afterEach, describe, expect, it } from "vitest";
import { showForm } from "../src/dialogs";

afterEach(() => {
  document.body.innerHTML = "";
});

const submit = () => document.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));

describe("Form", () => {
  it("stays open with the error its check gives, and closes with the values it takes", async () => {
    const answer = showForm("Street properties", [
      { label: "Width (m)", type: "number", value: 2, whole: true },
      { label: "Pedestrian", type: "checkbox", value: false },
      { label: "Lawn", type: "checkbox", value: false, disabled: true },
    ], ([width, pedestrian]) => (Number(width) < 3 && pedestrian === "false" ? "Too narrow." : null));
    const inputs = document.querySelectorAll("input");
    expect(inputs[0].step).toBe("1");
    expect(inputs[2].disabled).toBe(true);
    const error = document.querySelector<HTMLElement>(".dialog-error")!;
    expect(error.hidden).toBe(true);
    submit();
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe("Too narrow.");
    expect(document.querySelector("form")).not.toBeNull();
    inputs[1].checked = true;
    submit();
    expect(await answer).toEqual(["2", "true", "false"]);
    expect(document.querySelector("form")).toBeNull();
  });
});
