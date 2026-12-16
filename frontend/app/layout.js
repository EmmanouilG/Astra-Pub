import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import NavHeader from "./components/NavHeader";
import RagStatusBadge from "./components/RagStatusBadge";
import PwaSetup from "./components/PwaSetup";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata = {
  title: "Astra-Pub — AI Research Orchestration",
  description: "End-to-end agentic AI framework for scientific research orchestration, automated publication routing, and evidence-based manuscript synthesis.",
  keywords: "systematic review, research, AI, PRISMA, CONSORT, publication",
  authors: [{ name: "European University Cyprus — MSc Artificial Intelligence" }],
  appleWebApp: { capable: true, title: "Astra-Pub", statusBarStyle: "black" },
};

export const viewport = { themeColor: "#111827" };

export default function RootLayout({ children }) {
  // Browser extensions (e.g. Katalon Recorder) inject attributes onto <html>
  // before React hydrates, causing a dev-only hydration-mismatch warning.
  // suppressHydrationWarning is the Next.js-recommended way to ignore it.
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <NavHeader />
        {children}
        <RagStatusBadge />
        <PwaSetup />
      </body>
    </html>
  );
}