import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import NavHeader from "./components/NavHeader";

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
};

export default function RootLayout({ children }) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <NavHeader />
        {children}
      </body>
    </html>
  );
}