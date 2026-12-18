import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { PrivacyPolicy } from "./privacy-policy";
import { TermsOfService } from "./terms-of-service";
import { RIVET_CONTACT } from "@/lib/rivet-contact";

describe("public legal documents", () => {
  it("renders the privacy policy with a numbered contents list, the retention table, and RIVET's contact details", () => {
    render(<PrivacyPolicy />);
    expect(screen.getByRole("heading", { level: 1, name: "Privacy policy" })).toBeInTheDocument();
    const contents = screen.getByRole("navigation", { name: "Contents" });
    expect(within(contents).getAllByRole("link")).toHaveLength(15);
    expect(within(contents).getByRole("link", { name: /National ID numbers/ })).toHaveAttribute("href", "#national-id");
    expect(screen.getByRole("heading", { level: 2, name: /How long we keep it/ })).toBeInTheDocument();
    expect(screen.getByText(/Twelve months after our last contact/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: RIVET_CONTACT.phoneDisplay })).toHaveAttribute("href", "tel:+962778378608");
    expect(screen.getByRole("link", { name: RIVET_CONTACT.instagramHandle })).toHaveAttribute("href", "https://instagram.com/rivet.jo");
    expect(screen.getByRole("link", { name: "Terms of service" })).toHaveAttribute("href", "/terms");
  });

  it("renders the terms with the data processing addendum and electronic-signature clause", () => {
    render(<TermsOfService />);
    expect(screen.getByRole("heading", { level: 1, name: "Terms of service" })).toBeInTheDocument();
    expect(within(screen.getByRole("navigation", { name: "Contents" })).getAllByRole("link")).toHaveLength(20);
    expect(screen.getByRole("heading", { level: 2, name: /Data and the processing addendum/ })).toBeInTheDocument();
    expect(screen.getByText(/Electronic Transactions Law No. 15 of 2015/)).toBeInTheDocument();
    expect(screen.getByText(/09:00 to 21:00 Amman time/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", "/privacy");
  });

  it("publishes version 1.4 with the beta period right after availability, and points notices at the contact section", () => {
    render(<TermsOfService />);
    expect(screen.getByText(/Version 1\.4 · 18 December 2026/)).toBeInTheDocument();
    const titles = within(screen.getByRole("navigation", { name: "Contents" })).getAllByRole("link").map((link) => link.textContent);
    expect(titles[9]).toMatch(/Availability and support/);
    expect(titles[10]).toMatch(/Beta period/);
    expect(titles[19]).toMatch(/Contact/);
    expect(within(screen.getByRole("navigation", { name: "Contents" })).getByRole("link", { name: /Beta period/ })).toHaveAttribute("href", "#beta-period");
    expect(screen.getByText(/unavailable for longer than the aim in section 10 allows/)).toBeInTheDocument();
    expect(screen.getByText(/check important records, such as payments, unpaid amounts and membership dates/)).toBeInTheDocument();
    expect(screen.getByText(/to RIVET at the details in section 20\./)).toBeInTheDocument();
  });

  it("sets out renewal due dates and the card payment terms in section 05, as agreement 1.4 does", () => {
    render(<TermsOfService />);
    const fees = document.getElementById("fees")!;
    expect(within(fees).getByText(/due 14 days after it is issued or 10 days before the renewal date, whichever is later/)).toBeInTheDocument();
    const card = within(fees).getByText(/Card payments are processed by our payment partner/);
    expect(card.textContent).toContain("US dollars instead of Jordanian dinars");
    expect(card.textContent).toContain("0.709 Jordanian dinars to one US dollar");
    expect(card.textContent).toContain("foreign currency fee of 2% of the total");
    expect(card.textContent).toContain("charged on each renewal date");
    expect(card.textContent).toContain("not paid within 3 days after the renewal date");
    expect(card.textContent).toContain("by email and with a notice in the Platform");
    expect(card.textContent).toContain("agreed to it in its subscription agreement or before paying by card");
    // The overdue rule for other methods is unchanged.
    expect(within(fees).getByText(/more than 14 days overdue we may suspend access after giving 7 days’ written notice/)).toBeInTheDocument();
  });

  it("names the plans RIVET sells and promises email, never WhatsApp reminders", () => {
    const { unmount } = render(<TermsOfService />);
    expect(screen.getByText(/Basic or Pro, as described on the website/)).toBeInTheDocument();
    expect(screen.queryByText(/Starter|Growth|WhatsApp reminders/)).not.toBeInTheDocument();
    unmount();
    render(<PrivacyPolicy />);
    expect(screen.getByText(/Version 1\.2 · 10 November 2026/)).toBeInTheDocument();
    expect(screen.getByText(/send operational email to their own members/)).toBeInTheDocument();
    expect(screen.getByText(/RIVET does not send WhatsApp or SMS messages/)).toBeInTheDocument();
    expect(screen.queryByText(/over WhatsApp|WhatsApp delivery providers|replying STOP/)).not.toBeInTheDocument();
  });
});
