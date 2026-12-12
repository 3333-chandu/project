import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { makeDocument } from "../../test/fixtures.js";
import ReadMode from "./ReadMode.jsx";

function setup(doc = makeDocument()) {
  const utils = render(<ReadMode document={doc} />);
  const reader = utils.container.querySelector(".reader");
  return { ...utils, reader };
}

const search = () => screen.getByRole("searchbox", { name: "Search in document" });

describe("ReadMode", () => {
  it("renders every page, headings as headings, and reflowed paragraph text", () => {
    setup();
    expect(screen.getAllByRole("region")).toHaveLength(3);
    expect(screen.getByRole("heading", { name: "Introduction" })).toBeTruthy();
    expect(
      screen.getByText("The quick brown fox jumps over the lazy dog. A well-known sentence."),
    ).toBeTruthy();
    expect(screen.getByText("(No text on this page)")).toBeTruthy();
  });

  it("can show the PDF's original line breaks instead", () => {
    const { container } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Aa" }));
    fireEvent.click(screen.getByLabelText("Keep the PDF's original line breaks"));
    const para = container.querySelector('[data-page="1"] [data-block="1"]');
    expect(para.textContent).toBe("The quick brown fox jumps\nover the lazy dog. A well-\nknown sentence.");
  });

  it("highlights search matches and cycles through them", () => {
    const { container } = setup();
    fireEvent.change(search(), { target: { value: "fox" } });

    const marks = container.querySelectorAll("mark.match");
    expect(marks).toHaveLength(2);
    expect(screen.getByText("1 / 2")).toBeTruthy();
    expect(container.querySelector("mark.active").dataset.match).toBe("0");

    fireEvent.keyDown(search(), { key: "Enter" });
    expect(screen.getByText("2 / 2")).toBeTruthy();
    expect(container.querySelector("mark.active").dataset.match).toBe("1");

    fireEvent.keyDown(search(), { key: "Enter" }); // wraps around
    expect(screen.getByText("1 / 2")).toBeTruthy();

    fireEvent.keyDown(search(), { key: "Enter", shiftKey: true }); // backwards wraps
    expect(screen.getByText("2 / 2")).toBeTruthy();

    // Highlighting never changes the text itself.
    expect(container.querySelector('[data-page="3"] [data-block="1"]').textContent).toBe("The fox rests.");
  });

  it("reports no matches and clears with Escape", () => {
    const { container } = setup();
    fireEvent.change(search(), { target: { value: "zebra" } });
    expect(screen.getByText("No matches")).toBeTruthy();
    fireEvent.keyDown(search(), { key: "Escape" });
    expect(search().value).toBe("");
    expect(container.querySelectorAll("mark")).toHaveLength(0);
  });

  it("navigates with page controls and the contents panel", () => {
    setup();
    const pageInput = screen.getByRole("textbox", { name: "Current page" });
    expect(pageInput.value).toBe("1");

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(pageInput.value).toBe("2");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();

    const contents = screen.getByRole("navigation", { name: "Contents" });
    fireEvent.click(within(contents).getByRole("button", { name: /Conclusion/ }));
    expect(pageInput.value).toBe("3");
    expect(screen.getByRole("button", { name: "Next page" }).disabled).toBe(true);
  });

  it("clamps typed page numbers to the document", () => {
    setup();
    const pageInput = screen.getByRole("textbox", { name: "Current page" });
    fireEvent.focus(pageInput);
    fireEvent.change(pageInput, { target: { value: "99" } });
    fireEvent.blur(pageInput);
    expect(pageInput.value).toBe("3");
  });

  it("applies and persists reading settings", () => {
    const { reader, unmount } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Aa" }));
    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    fireEvent.change(screen.getByLabelText(/Text size/), { target: { value: "22" } });

    expect(reader.dataset.theme).toBe("dark");
    expect(reader.style.getPropertyValue("--reader-font-size")).toBe("22px");

    unmount();
    const again = setup();
    expect(again.reader.dataset.theme).toBe("dark");
    expect(again.reader.style.getPropertyValue("--reader-font-size")).toBe("22px");
  });

  it("closes the settings panel with Escape", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Aa" }));
    expect(screen.getByRole("dialog", { name: "Reading settings" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows extraction warnings", () => {
    setup(makeDocument({ warnings: ["No text found on page(s): 2."] }));
    expect(screen.getByText("No text found on page(s): 2.")).toBeTruthy();
  });
});
