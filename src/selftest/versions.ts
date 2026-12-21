// Versions in the real app, on a real folder: build with
// VITE_CERNO_SELFTEST=versions-<name>. Lists what Cerno found (shots, version
// labels, files, questions, left-out files), then corrects one through the
// real dialog: number, back to automatic, combine, separate, combine again. That
// one stays, so a second launch shows that corrections come back from the
// folder (its `shots` are this run's `final`).
// Use a copy of the files, not a team folder: corrections are saved in it.

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const all = (sel: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLElement>(sel)];
const one = (sel: string) => document.querySelector<HTMLElement>(sel);
const byId = (id: string) => one(`[data-testid="${id}"]`);

async function until(what: string, test: () => boolean, ms = 60_000) {
  const end = performance.now() + ms;
  while (!test()) {
    if (performance.now() > end) throw new Error(`Timed out: ${what}`);
    await sleep(100);
  }
}

const shotRows = () => all('[data-testid="shot-list"] .shot');
const names = () => shotRows().map((el) => el.dataset.shot ?? "");
const tabs = () => all('[data-testid="version"]').map((el) => `${el.textContent?.trim()} = ${el.title}`);
const rows = () => all('[data-testid="version-row"]').map((el) => (el.innerText ?? "").replace(/\s*\n\s*/g, " | "));

/** The list stops changing once every file has been checked. */
async function settled() {
  await until("the shot list", () => shotRows().length > 0, 180_000);
  let last = "";
  for (let still = 0; still < 8; ) {
    const now = names().join("\n");
    still = now === last ? still + 1 : 0;
    last = now;
    await sleep(500);
  }
}

async function listing() {
  const out: { shot: string; versions: string[] }[] = [];
  for (let i = 0; i < shotRows().length; i += 1) {
    const row = shotRows()[i];
    row.click();
    await sleep(150);
    out.push({ shot: row.dataset.shot ?? "", versions: tabs() });
  }
  return out;
}

async function openRows(testId: string, row: string) {
  const box = byId(testId);
  if (!box) return [];
  if (!all(".left-out-row", box).length) all(".left-out-head", box)[0]?.click();
  await sleep(200);
  return all(row, box).map((el) => (el.innerText ?? "").replace(/\s*\n\s*/g, " | "));
}

function type(input: HTMLInputElement, text: string) {
  input.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Correct the first shot that Cerno has a suggestion for. */
async function correct(out: Record<string, unknown>) {
  let name = "";
  for (const el of shotRows()) {
    el.click();
    await sleep(150);
    el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await until("the versions dialog", () => !!byId("versions-dialog"));
    if (byId("combine-with") && rows().length) {
      name = el.dataset.shot ?? "";
      break;
    }
    all(".dialog-actions .is-primary", byId("versions-dialog")!)[0].click();
    await sleep(100);
  }
  if (!name) return void (out.corrected = "nothing to combine");
  out.corrected = name;
  out.start = rows();

  const number = () => one('[data-testid="version-row"] input') as HTMLInputElement;
  const before = number().value;
  type(number(), "99");
  await sleep(100);
  number().dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  await until("the new number", () => all('[data-testid="version-row"] input').some((el) => (el as HTMLInputElement).value === "99"));
  out.numbered = rows().length;
  byId("automatic")!.click();
  await until("the number to go back", () => number().value === before && !byId("automatic"));

  const other = byId("combine-with")!.dataset.shot;
  const combine = async () => {
    const count = rows().length;
    all('[data-testid="combine-with"]')
      .find((el) => el.dataset.shot === other)!
      .click();
    await until("the combined shot", () => rows().length > count && !names().includes(other!));
  };
  await combine();
  out.combined = { with: other, rows: rows() };

  const put = all('[data-testid="version-row"]').findIndex((el) => /Put here by/.test(el.innerText));
  all('[data-testid="separate"]')[put].click();
  await until("the separated file", () => rows().length === (out.combined as { rows: string[] }).rows.length - 1);
  out.separated = { rows: rows(), shots: names() };
  await combine();
  out.final = names();
  out.ok = true;
}

export async function runVersions(out: Record<string, unknown>) {
  await settled();
  out.shots = await listing();
  out.questions = await openRows("maybe", '[data-testid="maybe-row"]');
  out.leftOut = await openRows("left-out", '[data-testid="left-out-row"]');
  await correct(out);
}
