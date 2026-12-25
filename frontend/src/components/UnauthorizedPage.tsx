import { Home, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { StatusPage } from "@/components/StatusPage";
import { Button } from "@/components/ui/button";

/** For pages that need an account. */
export function UnauthorizedPage({ description }: { description?: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <StatusPage
      icon={Lock}
      code={401}
      title={t("pages.unauthorized.title")}
      description={description ?? t("pages.unauthorized.description")}
    >
      <Button
        onClick={() => navigate("/")}
        variant="outline"
        className="w-full border-neutral-700 bg-neutral-800 text-white hover:bg-neutral-700 sm:w-auto"
      >
        <Home className="mr-2 h-4 w-4" />
        {t("pages.notFound.backToHome")}
      </Button>
      <Button
        onClick={() => navigate("/login")}
        className="w-full bg-violet-500 text-white hover:bg-violet-600 sm:w-auto"
      >
        {t("auth.signIn")}
      </Button>
    </StatusPage>
  );
}
