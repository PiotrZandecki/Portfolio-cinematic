import { PortfolioOpening } from "@/components/portfolio/PortfolioOpening";
import { getPortfolioCopy } from "@/content/portfolio";

export default function Home() {
  return <PortfolioOpening copy={getPortfolioCopy("en")} locale="en" />;
}
