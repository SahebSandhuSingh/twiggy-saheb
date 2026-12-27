import type { Metadata } from "next";
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/fraunces";
import "@fontsource-variable/fraunces/wght-italic.css";
import "./globals.css";
import "./motion.css";
export const metadata: Metadata = {
  title: "Twiggy · Discover food",
  description: "Discover nearby restaurants and dishes that fit your food preferences.",
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN">
      <body>{children}</body>
    </html>
  );
}
