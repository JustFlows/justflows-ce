// SPDX-License-Identifier: MIT
import { useSession } from "@components/SessionProvider";
import { useT } from "../../../i18n/I18nProvider";
import { BackupCard } from "./BackupCard";

/** Backups on their own page under Settings → Backups & updates, beside Updates. */
export default function BackupsPage() {
  const { t } = useT();
  const installationRoot = useSession().session?.installationRoot === true;
  return (
    <div className="jf-page">
      <header className="jf-pagehead">
        <div className="jf-pagehead__text">
          <h1>{t("nav.backups")}</h1>
          <p>{t("backups.subtitle")}</p>
        </div>
      </header>
      <BackupCard installationRoot={installationRoot} />
    </div>
  );
}
