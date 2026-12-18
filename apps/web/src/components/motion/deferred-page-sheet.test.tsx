import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DeferredPageSheet } from "./deferred-page-sheet";
import { sheetDocument, startSheet } from "./sheet-link";
import { IDLE_SHEET, sheetStore } from "./sheet-store";

/** The player's chunk, held back until a test lets it arrive (or fail). */
const chunk = vi.hoisted(() => ({ attempts: 0, release: [] as Array<(fail: boolean) => void> }));
vi.mock("./page-sheet", async () => {
  chunk.attempts += 1;
  const fail = await new Promise<boolean>((resolve) => chunk.release.push(resolve));
  if (fail) throw new Error("chunk failed");
  return { PageSheet: () => <div data-testid="player" data-phase={sheetStore.get().phase} /> };
});
vi.mock("@/app/login/sign-in-art", () => ({ DrawingLoop: () => null }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }) }));

const arrive = async (fail = false) => {
  await act(async () => {
    await vi.waitFor(() => expect(chunk.release.length).toBeGreaterThan(0));
    chunk.release.shift()!(fail);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

describe("the deferred page sheet", () => {
  afterEach(() => {
    act(() => sheetStore.set(IDLE_SHEET));
    vi.restoreAllMocks();
  });

  it("goes the ordinary way when the player cannot be fetched", async () => {
    const loads = vi.spyOn(sheetDocument, "load").mockImplementation(() => {});
    const { container, unmount } = render(<DeferredPageSheet />);
    act(() => {
      expect(startSheet("/terms")).toBe(true);
    });
    await arrive(true);
    expect(loads).toHaveBeenCalledWith("/terms");
    expect(sheetStore.get().phase).toBe("idle");
    expect(container).toBeEmptyDOMElement();
    unmount();
  });

  it("renders nothing, and loads no player, until a sheet link asks; a sheet started early plays once it is in", async () => {
    const attempts = chunk.attempts;
    const { container, queryByTestId } = render(<DeferredPageSheet />);
    expect(container).toBeEmptyDOMElement();
    expect(chunk.attempts).toBe(attempts);
    // Mounted, it already counts as the player: the sheet waits in the store.
    act(() => {
      expect(startSheet("/terms")).toBe(true);
    });
    expect(sheetStore.get().phase).toBe("rack");
    expect(container).toBeEmptyDOMElement();
    await arrive();
    expect(queryByTestId("player")).toHaveAttribute("data-phase", "rack");
  });
});
