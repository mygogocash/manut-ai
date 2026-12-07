// The composer's + and its sheet (src/chat/Attach.tsx, item 343): it opens above the box, takes one text file or pasted text,
// refuses in the person's words what the API would refuse (too long, empty, a picture), says that pictures and other files are
// not sent yet, closes with Escape or Cancel, and waits while a file is already attached. A composer given no + has none, as
// a Mac chat's has none.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { AttachedChip, useAttach, type AttachWords } from "../src/chat/Attach";
import type { Attachment } from "../src/chat/attachRules";
import { Composer } from "../src/chat/Composer";

const words: AttachWords = {
  attach: "Attach a text file",
  title: "Attach",
  chooseFile: "Choose a text file",
  pasteLabel: "Or paste text",
  nameLabel: "Name it (optional)",
  addPasted: "Attach the text",
  cancel: "Cancel",
  textOnly: "Pictures and other files can't be sent yet. Text only.",
  remove: (name) => `Remove ${name}`,
  chars: (count) => `${count} characters`,
  why: { binary: "Only text can be attached.", too_long: "Too long: 20,000 characters at most.", empty: "There's nothing in it.", bad_name: "That name can't be used." },
};

/** A page that holds what is attached, as ManutThread does, and what it sent. */
function Page({ sent, wordless = false }: { sent: { text: string; file: Attachment | null }[]; wordless?: boolean }) {
  const [file, setFile] = useState<Attachment | null>(null);
  const { plus, sheet } = useAttach({ words, disabled: false, held: file !== null, onAttach: setFile });
  return (
    <footer>
      {sheet}
      {file && <AttachedChip words={words} file={file} onRemove={() => setFile(null)} />}
      <Composer label="Message Manut" sendLabel="Send" locked={false} attach={plus} hasFile={wordless && file !== null} send={(text) => (sent.push({ text, file }), setFile(null))} />
    </footer>
  );
}

const chooseFile = async (file: File) => {
  await act(async () => {
    fireEvent.change(screen.getByTestId("chat-attach-input"), { target: { files: [file] } });
  });
};

describe("the + sheet", () => {
  it("opens above the box, takes pasted text with its name, and sends it once with the next message", async () => {
    const sent: { text: string; file: Attachment | null }[] = [];
    render(<Page sent={sent} />);
    expect(screen.queryByTestId("chat-attach-sheet")).toBeNull();
    fireEvent.click(screen.getByTestId("chat-attach"));
    const sheet = screen.getByTestId("chat-attach-sheet");
    expect(screen.getByTestId("chat-attach").getAttribute("aria-expanded")).toBe("true");
    expect(sheet.textContent).toContain(words.textOnly);
    fireEvent.change(screen.getByTestId("chat-attach-text"), { target: { value: "rice,48\neggs,5" } });
    fireEvent.change(screen.getByTestId("chat-attach-name"), { target: { value: "prices.csv" } });
    fireEvent.click(screen.getByTestId("chat-attach-add"));
    expect(screen.queryByTestId("chat-attach-sheet")).toBeNull();
    expect(screen.getByTestId("chat-attached").textContent).toContain("prices.csv");
    expect(screen.getByTestId("chat-attached").textContent).toContain("14 characters");
    // one file a message: the + waits while one is attached
    expect((screen.getByTestId("chat-attach") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Message Manut" }), { target: { value: "What changed?" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    expect(sent).toEqual([{ text: "What changed?", file: { name: "prices.csv", text: "rice,48\neggs,5" } }]);
    expect(screen.queryByTestId("chat-attached")).toBeNull();
  });

  it("takes a chosen text file, and refuses a picture and a file too long without attaching anything", async () => {
    render(<Page sent={[]} />);
    fireEvent.click(screen.getByTestId("chat-attach"));
    await chooseFile(new File(["\u0089PNG"], "shop.png", { type: "image/png" }));
    expect(screen.getByTestId("chat-attach-refused").textContent).toBe(words.why.binary);
    await chooseFile(new File(["a".repeat(20_001)], "long.txt", { type: "text/plain" }));
    expect(screen.getByTestId("chat-attach-refused").textContent).toBe(words.why.too_long);
    expect(screen.queryByTestId("chat-attached")).toBeNull();
    await chooseFile(new File(["rice,48"], "prices.csv", { type: "text/csv" }));
    expect(screen.getByTestId("chat-attached").textContent).toContain("prices.csv");
  });

  it("refuses pasted text that is too long or a name the API would not take, and offers no Attach for nothing", () => {
    render(<Page sent={[]} />);
    fireEvent.click(screen.getByTestId("chat-attach"));
    expect((screen.getByTestId("chat-attach-add") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId("chat-attach-text"), { target: { value: "ก".repeat(20_001) } });
    fireEvent.click(screen.getByTestId("chat-attach-add"));
    expect(screen.getByTestId("chat-attach-refused").textContent).toBe(words.why.too_long);
    fireEvent.change(screen.getByTestId("chat-attach-text"), { target: { value: "hello" } });
    fireEvent.change(screen.getByTestId("chat-attach-name"), { target: { value: 'say "hi"' } });
    fireEvent.click(screen.getByTestId("chat-attach-add"));
    expect(screen.getByTestId("chat-attach-refused").textContent).toBe(words.why.bad_name);
    expect(screen.queryByTestId("chat-attached")).toBeNull();
  });

  it("offers only text files to the chooser", () => {
    render(<Page sent={[]} />);
    fireEvent.click(screen.getByTestId("chat-attach"));
    const accept = screen.getByTestId("chat-attach-input").getAttribute("accept") ?? "";
    expect(accept).toContain(".txt");
    expect(accept).not.toMatch(/image|pdf|video|audio|\*\/\*/);
  });

  it("closes with Escape or Cancel and gives the focus back to the +", () => {
    render(<Page sent={[]} />);
    fireEvent.click(screen.getByTestId("chat-attach"));
    fireEvent.keyDown(screen.getByTestId("chat-attach-text"), { key: "Escape" });
    expect(screen.queryByTestId("chat-attach-sheet")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("chat-attach"));
    fireEvent.click(screen.getByTestId("chat-attach"));
    fireEvent.click(screen.getByTestId("chat-attach-cancel"));
    expect(screen.queryByTestId("chat-attach-sheet")).toBeNull();
  });

  it("takes the attached file off with its own button", () => {
    render(<Page sent={[]} />);
    fireEvent.click(screen.getByTestId("chat-attach"));
    fireEvent.change(screen.getByTestId("chat-attach-text"), { target: { value: "hello" } });
    fireEvent.click(screen.getByTestId("chat-attach-add"));
    fireEvent.click(screen.getByRole("button", { name: "Remove pasted.txt" }));
    expect(screen.queryByTestId("chat-attached")).toBeNull();
    expect((screen.getByTestId("chat-attach") as HTMLButtonElement).disabled).toBe(false);
  });

  it("is not there in a composer given no +, as a Mac chat's is not", () => {
    render(<Composer label="Message" sendLabel="Send" locked={false} send={() => undefined} />);
    expect(screen.queryByTestId("chat-attach")).toBeNull();
  });
});

describe("a file with no words (item 343c)", () => {
  it("makes Send ready once a file is held, sends empty words, and is not ready again after it left", () => {
    const sent: { text: string; file: Attachment | null }[] = [];
    render(<Page sent={sent} wordless />);
    const send = screen.getByTestId("chat-send") as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.click(screen.getByTestId("chat-attach"));
    fireEvent.change(screen.getByTestId("chat-attach-text"), { target: { value: "rice,48" } });
    fireEvent.click(screen.getByTestId("chat-attach-add"));
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    expect(sent).toEqual([{ text: "", file: { name: expect.any(String), text: "rice,48" } }]);
    expect(send.disabled).toBe(true);
  });

  it("with spaces only and a file, sends the words as typed and not before a file is held", () => {
    const sent: { text: string; file: Attachment | null }[] = [];
    render(<Page sent={sent} wordless />);
    fireEvent.change(screen.getByRole("textbox", { name: "Message Manut" }), { target: { value: "   " } });
    expect((screen.getByTestId("chat-send") as HTMLButtonElement).disabled).toBe(true);
  });

  it("stays as it was for a page that does not take a file with no words", () => {
    render(<Page sent={[]} />);
    fireEvent.click(screen.getByTestId("chat-attach"));
    fireEvent.change(screen.getByTestId("chat-attach-text"), { target: { value: "rice,48" } });
    fireEvent.click(screen.getByTestId("chat-attach-add"));
    expect((screen.getByTestId("chat-send") as HTMLButtonElement).disabled).toBe(true);
  });
});
