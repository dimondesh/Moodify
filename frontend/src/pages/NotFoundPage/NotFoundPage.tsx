// frontend/src/pages/NotFoundPage/NotFoundPage.tsx

import { Home, Music2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../components/ui/button";
import { StatusPage } from "../../components/StatusPage";
import { useTranslation } from "react-i18next"; 

export default function NotFoundPage() {
  const { t } = useTranslation(); 
  const navigate = useNavigate();

  return (
    <StatusPage
      icon={Music2}
      code={404}
      title={t("pages.notFound.title")}
      description={t("pages.notFound.description")}
    >
      <Button
        onClick={() => navigate(-1)}
        variant="outline"
        className="bg-neutral-800 hover:bg-neutral-700 text-white border-neutral-700 w-full sm:w-auto"
      >
        {t("pages.notFound.goBack")}
      </Button>
      <Button
        onClick={() => navigate("/")}
        className="bg-violet-500 hover:bg-violet-600 text-white w-full sm:w-auto"
      >
        <Home className="mr-2 h-4 w-4" />
        {t("pages.notFound.backToHome")}
      </Button>
    </StatusPage>
  );
}
