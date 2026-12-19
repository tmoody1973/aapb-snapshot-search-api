import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Home } from "lucide-react";
import { ReelMark } from "@/components/SiteLayout";
import { useEffect } from "react";
import { useLocation } from "wouter";

// Hosting answers this path with HTTP 404 while still serving the app.
const NOT_FOUND_PATH = "/404";

// Render for unknown routes and for items the server confirmed missing (e.g. `/page/:id`).
// The redirect is irreversible: never render while loading, on other errors, or before auth resolves.
export default function NotFound() {
  const [, setLocation] = useLocation();

  useEffect(() => {
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex";
    document.head.appendChild(robots);

    // Full-page navigation: a client-side route change sends no request, so no 404 status.
    if (window.location.pathname.replace(/\/$/, "") !== NOT_FOUND_PATH) {
      window.location.replace(NOT_FOUND_PATH);
    }

    return () => robots.remove();
  }, []);

  const handleGoHome = () => {
    setLocation("/");
  };

  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-background ledger-grid px-4">
      <Card className="w-full max-w-lg border-2 border-ink rounded-[3px] bg-card">
        <CardContent className="pt-10 pb-10 text-center">
          <div className="flex justify-center mb-6">
            <ReelMark size={56} />
          </div>
          <h1 className="text-5xl font-semibold text-ink mb-2">404</h1>
          <h2 className="text-xl font-semibold text-ink/80 mb-4">This tape isn't in the archive</h2>
          <p className="text-muted-foreground mb-8 leading-relaxed">
            The page you asked for doesn't exist. It may have been moved, or the link may be mistyped.
          </p>
          <div id="not-found-button-group" className="flex flex-col sm:flex-row gap-3 justify-center">
            <Button
              onClick={handleGoHome}
              className="bg-rust hover:bg-rust/90 text-paper px-6 py-2.5 rounded-[3px]"
            >
              <Home className="w-4 h-4 mr-2" />
              Back to the home page
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
