/**
 * Modal dialogs of the application, all of one style: forms, choices and
 * messages. Keys typed in them are not editor hotkeys.
 */

/** A field of a form. A yes-or-no setting is a checkbox: its value true or false, entered as "true" or "false". */
export interface FormField {
  label: string;
  type: "checkbox" | "color" | "number" | "select" | "text";
  value: string | number | boolean;
  min?: number;
  max?: number;
  /** A number field takes whole numbers only. */
  whole?: boolean;
  /** Shown greyed out, not to be changed. */
  disabled?: boolean;
  /** The index of a checkbox field of the form: greyed out while it is checked. */
  disabledBy?: number;
  /** The choices of a select field: its value is one of them. */
  options?: string[];
  /** Caption of the box the field is shown in, with the fields of the same group next to it. */
  group?: string;
}

/** The overlay a dialog box is shown on, covering the window; closed by `close`. */
function openOverlay(box: HTMLElement): () => void {
  const overlay = document.createElement("div");
  overlay.className = "dialog-overlay";
  box.classList.add("dialog");
  box.addEventListener("keydown", (e) => e.stopPropagation()); // not editor hotkeys
  overlay.append(box);
  document.body.append(overlay);
  return () => overlay.remove();
}

function heading(text: string): HTMLHeadingElement {
  const h = document.createElement("h2");
  h.textContent = text;
  return h;
}

function button(text: string, type: "button" | "submit" = "button"): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = type;
  b.textContent = text;
  return b;
}

/**
 * Checks the values of a form as entered (see showForm): the error to show
 * in it, keeping it open, or null if they may be taken.
 */
export type FormCheck = (values: string[]) => string | null;

/**
 * A modal form. Resolves to the values entered, or null if cancelled. Fields
 * of a group are shown in a captioned box; the boxes side by side, 2 a row.
 * A field may be greyed out while a checkbox is checked (`disabledBy`); its
 * value is still given, unchecked by the browser.
 * Each field's limits are checked by the browser; values that `check`
 * refuses keep the form open, its error shown above the buttons.
 */
export function showForm(title: string, fields: FormField[], check?: FormCheck): Promise<string[] | null> {
  return new Promise((resolve) => {
    const form = document.createElement("form");
    form.append(heading(title));
    const groups = new Map<string, HTMLFieldSetElement>();
    /** Where the field goes: the box of its group, made when first needed, or the form. */
    const place = (field: FormField): HTMLElement => {
      if (field.group === undefined) return form;
      let box = groups.get(field.group);
      if (!box) {
        if (groups.size === 0) {
          const grid = document.createElement("div");
          grid.className = "dialog-groups";
          form.append(grid);
        }
        box = document.createElement("fieldset");
        const legend = document.createElement("legend");
        legend.textContent = field.group;
        box.append(legend);
        form.querySelector(".dialog-groups")!.append(box);
        groups.set(field.group, box);
      }
      return box;
    };
    const inputs = fields.map((field) => {
      const label = document.createElement("label");
      const caption = document.createElement("span");
      caption.textContent = field.label;
      if (field.type === "select") {
        const select = document.createElement("select");
        for (const option of field.options ?? []) select.add(new Option(option));
        select.value = String(field.value);
        select.disabled = !!field.disabled;
        label.append(caption, select);
        place(field).append(label);
        return select;
      }
      const input = document.createElement("input");
      input.type = field.type;
      if (field.type === "checkbox") input.checked = field.value === true;
      else input.value = String(field.value);
      input.disabled = !!field.disabled;
      if (field.type === "number") {
        input.required = true;
        input.step = field.whole ? "1" : "any";
        if (field.min !== undefined) input.min = String(field.min);
        if (field.max !== undefined) input.max = String(field.max);
      }
      label.append(caption, input);
      place(field).append(label);
      return input;
    });
    // Fields greyed out while a checkbox is checked follow it.
    fields.forEach((field, i) => {
      const box = field.disabledBy === undefined ? null : inputs[field.disabledBy];
      if (!(box instanceof HTMLInputElement) || box.type !== "checkbox") return;
      const follow = () => { inputs[i].disabled = !!field.disabled || box.checked; };
      box.addEventListener("change", follow);
      follow();
    });
    const error = document.createElement("p");
    error.className = "dialog-error";
    error.hidden = true;
    const buttons = document.createElement("div");
    buttons.className = "dialog-buttons";
    const cancel = button("Cancel");
    buttons.append(button("OK", "submit"), cancel);
    form.append(error, buttons);

    const closeOverlay = openOverlay(form);
    const close = (values: string[] | null) => {
      closeOverlay();
      resolve(values);
    };
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const values = inputs.map((input) =>
        (input instanceof HTMLInputElement && input.type === "checkbox" ? String(input.checked) : input.value));
      const refused = check?.(values) ?? null;
      if (refused === null) {
        close(values);
      } else {
        error.textContent = refused;
        error.hidden = false;
      }
    });
    cancel.addEventListener("click", () => close(null));
    form.addEventListener("keydown", (e) => {
      if (e.key === "Escape") close(null);
    });
    inputs[0]?.focus();
    if (inputs[0] instanceof HTMLInputElement && inputs[0].type !== "checkbox") inputs[0].select();
  });
}

/** A modal form of one field: resolves to the text entered, or null if cancelled. */
export async function askValue(label: string, value: string, number = false): Promise<string | null> {
  const values = await showForm(label, [{ label: "", type: number ? "number" : "text", value }]);
  return values && values[0];
}

/** A modal message with a button per choice. Resolves to the choice clicked, or null on Esc. */
export function showChoice(message: string, choices: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    const box = document.createElement("div");
    box.tabIndex = -1;
    const buttons = document.createElement("div");
    buttons.className = "dialog-buttons";
    box.append(heading(message), buttons);
    const closeOverlay = openOverlay(box);
    const close = (choice: string | null) => {
      closeOverlay();
      resolve(choice);
    };
    for (const choice of choices) {
      const b = button(choice);
      b.addEventListener("click", () => close(choice));
      buttons.append(b);
    }
    box.addEventListener("keydown", (e) => {
      if (e.key === "Escape") close(null);
    });
    (buttons.firstElementChild as HTMLElement | null)?.focus();
  });
}

/** A modal message, closed by OK or Esc. */
export function showMessage(message: string): void {
  void showChoice(message, ["OK"]);
}
