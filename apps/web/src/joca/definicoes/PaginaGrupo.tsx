import {
  JOCA_SETTINGS_CATALOG,
  type JocaSettingsGroupId,
} from "@t3tools/client-runtime/state/joca-definicoes";
import { useNavigate } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { Fragment, Suspense } from "react";

import { Button } from "~/components/ui/button";
import {
  SettingsLoadingNotice,
  SettingsPageContainer,
  SettingsPageExtrasContext,
  SettingsRow,
  SettingsSection,
} from "~/components/settings/settingsLayout";
import { SETTINGS_SECTION_LABELS, type SettingsPath } from "~/components/settings/settingsSearch";
import { useHasMcpGatewayEnvironment } from "~/components/settings/useAvailableSettingsSearchItems";
import { textoDoEcra } from "../i18n/texto";
import { EscolhasPorEnviar } from "./EscolhasPorEnviar";
import { AREA_PAGES, defaultSettingsPage, GROUP_PAGES } from "./paginas";
import { preloadSettingsPage, SETTINGS_PAGE_COMPONENTS } from "./paginasComponentes";
import { settingsLocation } from "./rotas";
import { JOCA_SETTINGS_RENDERERS } from "./seccoes";
import { useJocaSettingsAccess } from "./useAcessoDefinicoes";
import { useRenderedSettingsLocation } from "./usePaginaDefinicoes";

const ADVANCED_PAGE_HINTS: Readonly<Partial<Record<SettingsPath, string>>> = {
  "/settings/maintenance": msg("Updates in the background, disk space and cleanup."),
  "/settings/diagnostics": msg("What is running and what went wrong, for when you ask for help."),
  "/settings/devices": msg("Virtual iPhones and Android phones to test apps on."),
  "/settings/worktrees": msg("The separate project copies chats work in."),
  "/settings/labs": msg("Features still being tried out. They can change or go away."),
};

/** Where the group's own page stands among the areas' sections, which say their order. */
const PAGE_ORDER = 10;

/** The sections areas registered for the group. One with nothing to offer here stays out. */
function useAreaSections(group: JocaSettingsGroupId) {
  const access = useJocaSettingsAccess();
  const sections = JOCA_SETTINGS_CATALOG.filter(
    (section) =>
      section.groupId === group &&
      AREA_PAGES[section.area] === undefined &&
      section.options.some((option) => option.availability(access) !== "hidden"),
  );
  if (sections.length === 0) return null;
  const draw = (section: (typeof sections)[number]) => (
    <Fragment key={section.id}>{JOCA_SETTINGS_RENDERERS[section.area]?.(section)}</Fragment>
  );
  return {
    before: sections.filter(({ order }) => order <= PAGE_ORDER).map(draw),
    after: sections.filter(({ order }) => order > PAGE_ORDER).map(draw),
  };
}

function useGroupPages(group: JocaSettingsGroupId): ReadonlyArray<SettingsPath> {
  const hasTools = useHasMcpGatewayEnvironment();
  return GROUP_PAGES[group]
    .map(({ page }) => page)
    .filter((page) => page !== "/settings/tools" || hasTools);
}

function PageTabs({
  pages,
  current,
}: {
  readonly pages: ReadonlyArray<SettingsPath>;
  readonly current: SettingsPath;
}) {
  const navigate = useNavigate();
  const gt = useGT();
  const m = useMessages();
  return (
    <nav
      aria-label={gt`Pages in this group`}
      className="flex shrink-0 flex-wrap gap-1 border-b px-4 py-2"
    >
      {pages.map((page) => (
        <Button
          key={page}
          size="xs"
          variant={page === current ? "secondary" : "ghost-muted"}
          aria-current={page === current ? "page" : undefined}
          onPointerEnter={() => preloadSettingsPage(page)}
          onFocus={() => preloadSettingsPage(page)}
          onClick={() =>
            void navigate({ ...settingsLocation(page), replace: true, hashScrollIntoView: false })
          }
        >
          {m(SETTINGS_SECTION_LABELS[page])}
        </Button>
      ))}
    </nav>
  );
}

/** Advanced opens closed: names and what each is for, and nothing to change yet. */
function PageList({ pages }: { readonly pages: ReadonlyArray<SettingsPath> }) {
  const navigate = useNavigate();
  const gt = useGT();
  const m = useMessages();
  return (
    <SettingsPageContainer>
      <SettingsSection title={gt`Advanced`} hideTitle>
        {pages.map((page) => (
          <SettingsRow
            key={page}
            title={m(SETTINGS_SECTION_LABELS[page])}
            description={ADVANCED_PAGE_HINTS[page] ? m(ADVANCED_PAGE_HINTS[page]) : undefined}
            control={
              <Button
                size="sm"
                variant="outline"
                aria-label={gt`Open ${{ page: textoDoEcra(m(SETTINGS_SECTION_LABELS[page])) }}`}
                onPointerEnter={() => preloadSettingsPage(page)}
                onClick={() =>
                  void navigate({
                    ...settingsLocation(page),
                    replace: true,
                    hashScrollIntoView: false,
                  })
                }
              >
                <T>Open</T>
                <ChevronRightIcon aria-hidden />
              </Button>
            }
          />
        ))}
      </SettingsSection>
    </SettingsPageContainer>
  );
}

function GroupContent({
  group,
  page,
}: {
  readonly group: JocaSettingsGroupId;
  readonly page: SettingsPath | null;
}) {
  const pages = useGroupPages(group);
  const areaSections = useAreaSections(group);
  const Page = page === null ? null : SETTINGS_PAGE_COMPONENTS[page];
  return (
    <>
      {page !== null && pages.length > 1 ? <PageTabs pages={pages} current={page} /> : null}
      {group === "general" || group === "machines" ? <EscolhasPorEnviar /> : null}
      <Suspense
        fallback={
          <SettingsPageContainer>
            <SettingsLoadingNotice />
          </SettingsPageContainer>
        }
      >
        {/* Inside, or the sections are drawn while the page loads and again when it arrives,
            and what was being done in them is lost. */}
        <SettingsPageExtrasContext
          value={page === defaultSettingsPage(group) ? areaSections : null}
        >
          {Page === null ? <PageList pages={pages} /> : <Page key={page} />}
        </SettingsPageExtrasContext>
      </Suspense>
    </>
  );
}

export function PaginaGrupo() {
  const { location } = useRenderedSettingsLocation();
  return location === null ? null : <GroupContent group={location.group} page={location.page} />;
}
