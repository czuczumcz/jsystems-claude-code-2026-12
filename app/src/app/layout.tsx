import type { Metadata } from "next";
import localFont from "next/font/local";
import { Header } from "@/components/layout/header";
import "./globals.css";

const aspekta = localFont({
  src: [
    { path: "../fonts/Aspekta-400.woff2", weight: "400", style: "normal" },
    { path: "../fonts/Aspekta-600.woff2", weight: "600", style: "normal" },
    { path: "../fonts/Aspekta-800.woff2", weight: "800", style: "normal" },
  ],
  variable: "--font-aspekta",
  display: "swap",
  fallback: ["Arial", "sans-serif"],
});

export const metadata: Metadata = {
  title: "Decision Copilot — serwis sprzętu",
  description: "Asystent decyzji reklamacyjnych i zwrotów dla serwisu sprzętu.",
};

// The header reads server config (business date), so the layout renders per request.
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pl" className={`${aspekta.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <Header />
        <main className="mx-auto w-full max-w-[1280px] flex-1 px-6 py-8">{children}</main>
      </body>
    </html>
  );
}
