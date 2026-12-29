import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SupplySphere | Supply Chain & Operations Platform",
  description:
    "Unified procurement, warehouse management, production planning, and quality management platform.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
