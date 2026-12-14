import { Mona_Sans } from "next/font/google";

/** Weight only (40 KB): sign-in headings and captions, which never widen. */
export const monaSansText = Mona_Sans({ subsets: ["latin"], variable: "--font-mona", display: "swap" });
