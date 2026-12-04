# UPDATES !!!

## Po pierwszym dniu (2.12)

**Czat i slajdy**
- [Podsumowanie - dzień 1](course-materials/zoom-summary-chat-history/day-1-summary.md)
- [Historia czatu - dzień 1](course-materials/zoom-summary-chat-history/day-1-chat-history.md)
- [Jak działają LLM i aplikacje agentowe](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/Prezentacja_01b_Jak_dzialaja_LLM.html)
- [Trendy w AI](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/Prezentacja_02_Podstawy_AI.html)

---

# Claude Code - od zera do zespołu agentów AI (JSystems)

**Materiały szkoleniowe: [devpowers.com/szkolenia/jsystems/claude-code-2026-12](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/)**

- [Zakres i wszystkie materiały](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/index.html#prezentacje)
- [Slajdy](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/index.html#prezentacje)
- [Biblioteka promptów](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/prompty.html) · [Ćwiczenia](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/cwiczenia.html) · [Checklisty](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/checklisty.html) · [Słownik AI](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/slownik-ai.html)
- [Wyniki ankiety przed szkoleniem](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/raport-przed.html) · [Odpowiedzi na pytania z kursu](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/pytania.html) (uzupełniamy po każdym dniu)


Repozytorium uczestnika szkolenia JSystems (2-4.12.2026, online, 09:00-16:00). Przerwy w godzinach 11:00-11:15, 13:00-13:30 i 14:30-14:45. W czasie szkolenia (3 dni) przechodzimy pełny cykl wytwarzania oprogramowania z agentami AI: od pomysłu i wymagań (PRD), przez decyzje architektoniczne (ADR), plan, implementację i testy, po code review, bezpieczeństwo i CI/CD.

Głównym narzędziem warsztatu jest **Claude Code CLI** na przygotowanych maszynach Windows Server 2025 (8 vCPU, 16 GB RAM, PowerShell 7). Claude Desktop i Claude Code w przeglądarce omawiamy jako pozostałe tryby pracy; Codex i Copilot służą wyłącznie porównaniom. Możesz pracować w swoim stosie (np. Java, C# / .NET, Python, SQL); przykład prowadzącego powstaje w TypeScript.

Głównym projektem jest **AI Chat**: backend TypeScript z Vercel AI SDK, streaming odpowiedzi i frontend React z `useChat`, rozwijany według PRD uzgodnionego podczas zajęć. Możesz też pracować nad własnym pomysłem, stosując ten sam proces. Po PRD omów architekturę i biblioteki, zapisz decyzje w ADR, ułóż plan i zależności zadań, a potem implementuj, testuj i przeglądaj zmiany przed utworzeniem PR. Prompt PRD w bibliotece promptów nie zastępuje dokumentu poprawionego z grupą.

Zajęcia: 09:00-16:00 czasu polskiego (Europe/Warsaw), online przez Zoom. [Przygotowanie do zajęć](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/preflight.html). [Prompty AI Chat](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/prompty.html) zawierają pełne zadania. Przykłady specjalistów w [bibliotece konfiguracji](course-materials/agent-configs/claude/ai-chat-examples.md) są nieaktywne; własne definicje powstaną podczas ćwiczenia z sub-agentami. Kod aplikacji, PRD i ADR tworzymy na zajęciach, nie są gotowym rozwiązaniem w tym repozytorium.

## Start na Windows

Utwórz [własny fork na GitHubie](https://github.com/LucasMatuszewski/jsystems-claude-code-2026-12/fork). W swoim forku kliknij **Code**, wybierz **HTTPS** i skopiuj adres. Jeśli kurs nie korzysta z forków, użyj adresu repozytorium kursu. Otwórz PowerShell 7 w katalogu, w którym chcesz trzymać projekt (na maszynie kursowej najlepiej na dysku `D:`), i wykonuj kolejno po jednym poleceniu:

```powershell
$forkUrl = Read-Host "Wklej adres HTTPS swojego forka"
```

```powershell
git clone $forkUrl jsystems-claude-code-2026-12
```

```powershell
Set-Location jsystems-claude-code-2026-12
```

```powershell
git switch -c feat/moja-aplikacja
```

```powershell
claude
```

Każde polecenie jest w osobnym bloku, bo Windows PowerShell 5.1 nie obsługuje `&&`, a długie polecenia łatwo uszkodzić przy wklejaniu. Claude Code uruchamiasz w katalogu głównym repozytorium. Przejrzyj pytanie o zaufanie do folderu i zaakceptuj przygotowane repozytorium. Wspólne ustawienia projektu są w `.claude/settings.json` (uprawnienia, polecenia Git wymagające zgody) i `.mcp.json` (Context7); instrukcje dla agenta w `AGENTS.md`, importowanym przez `CLAUDE.md`. Zarządzana polityka maszyny może dodatkowo ograniczać dostęp. Zanim dodasz prawdziwy klucz API, przeczytaj sekcję [Granice](#granice).

## Biblioteka dodatkowa

`course-materials/` zawiera szeroką bibliotekę pełnych promptów, danych syntetycznych, checklist, przykładów konfiguracji i materiałów o innych agentach. To zasób do późniejszego czytania, nie lista narzędzi wymaganych na warsztacie. [Pełne prompty historyczne](course-materials/Prompt%20examples/) zachowano bez skracania; starsze twierdzenia o produktach, licencjach i komendach wymagają ponownego sprawdzenia. Podczas pracy z wybraną aplikacją agent nie powinien sam przeszukiwać `course-materials/`: zawarte tam PRD, ADR i instrukcje są przykładami, a nie wymaganiami tego projektu. Otwórz konkretny materiał dopiero wtedy, gdy go o to poprosisz.

W bibliotece znajdują się również **archiwalne materiały z wcześniejszego kursu o Claude Code**: [notatki](course-materials/Course%20INDEX%20-%20AI%20in%20Programming.md), [quiz](course-materials/quizzes/day-1-anonymous-ai-basics-quiz.md), [przykłady konfiguracji](course-materials/agent-configs/claude/) i [słownik PDF](course-materials/AI%20dla%20Programist%C3%B3w%20-%20S%C5%82ownik%20przed%20szkoleniem.pdf). Zachowano je jako źródła do ponownego wykorzystania, **nie jako aktualną konfigurację tego warsztatu**. Przykłady ustawień i skrypty należy dostosować i sprawdzić przed użyciem.

Mapę całej biblioteki znajdziesz w [przewodniku po materiałach](course-materials/COURSE-GUIDE.md). Skill `course-coach` (po `npx --yes skills@latest experimental_install`) tłumaczy pojęcia, wskazuje materiały, układa osobisty plan po szkoleniu i tworzy fiszki oraz quizy: poproś agenta "Użyj course-coach: ...".

Wybierz materiał do zadania:

- **Prompty i planowanie:** [PRD AI Chat](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/prompty.html#P01-prd-serwis), [ADR TypeScript](course-materials/Prompt%20examples/ADR-generation-typescript-vercel-ai-sdk.md), [PRD z danymi i modelem decyzyjnym Jev](course-materials/Prompt%20examples/PRD-electronics-returns-jev-sql-app.md) i [jego ADR](course-materials/Prompt%20examples/ADR-generation-typescript-vercel-ai-sdk-jev-sqlite.md), [ADR Java](course-materials/Prompt%20examples/ADR-generation-java-openai-sdk-angular-material.md), [plan implementacji](course-materials/Prompt%20examples/Plan-SubAgents-matrix-dependency-map.md), [propozycja skilla planowania](https://github.com/EdukeyTeam/agent-toolbox/pull/28) (otwarty PR).
- **Konfiguracje agentów:** [ustawienia, uprawnienia, profile i skróty Bash/PowerShell](course-materials/agent-configs/).
- **Claude Code i AI Chat:** [przykłady sub-agentów i ustawień](course-materials/agent-configs/claude/ai-chat-examples.md), [statusline](course-materials/agent-configs/claude/), [headless review w GitHub Actions](course-materials/cicd-headless/claude-code-ai-chat.yml.example).
- **Porównanie z Codex na Windows:** [konfiguracja i test działania](course-materials/agent-configs/codex/WINDOWS-QUICKSTART-PL.md), [regresje sandboxa i formularzy pytań](course-materials/Research/codex-sandbox-facts-and-limitations-2026-11-06.md). Po zmianie konfiguracji zrestartuj daemon i zacznij nową sesję, zamiast wznawiać poprzednią.
- **Hooki i zgody:** [ochrona plików i przykłady hooków](course-materials/hooks-example/), [Context7](course-materials/hooks-example/context7/), [permissions a hooki](course-materials/hooks-example/context7/permissions-vs-hooks.md).
- **CI/CD i code review:** [przegląd przykładów](course-materials/cicd-headless/), [agent review dla różnych CI](course-materials/cicd-headless/agent-review/), [PR-Agent i Qodo](course-materials/cicd-headless/PR-Agent-Qodo/), [Codex i Bitbucket](course-materials/cicd-headless/codex-bitbucket/).
- **Ćwiczenia i dalsza lektura:** [dane syntetyczne](course-materials/exercise-data/), [workflow agentów i oszczędzanie tokenów](course-materials/Research/agent-workflows-and-token-budget-2026-10-24.md).

Przykłady są opcjonalne: skopiowanie repozytorium nie instaluje hooków ani profili. Przed uruchomieniem sprawdź instrukcję danego materiału, wersję narzędzia i politykę organizacji.

## Granice

Używaj wyłącznie danych syntetycznych. `.claude/settings.json` blokuje narzędziu Read odczyt `.env` i `secrets/`, ale reguła uprawnień nie chroni pliku w pełni: polecenie powłoki może odczytać go inną drogą. Przed dodaniem prawdziwego klucza API sprawdź blokadę na fałszywej wartości w dokładnie docelowym pliku; mocniejszą kontrolę daje hook z [przykładów hooków](course-materials/hooks-example/). Serwer z prawdziwym kluczem uruchamiaj z własnego terminala. Do tego czasu używaj modelu testowego bez klucza. Przed przekazaniem kontekstu agentowi sprawdź politykę organizacji i zakres dostępu. Przejrzyj każdy diff, wynik testów i uprawnienia proponowanych narzędzi. Testów nie zmieniaj po to, by ukryć nieukończone zachowanie.

Możliwość użycia chmury, Desktop, MCP i modeli zależy od konta oraz ustawień organizacji. Używasz własnej subskrypcji Claude albo konta zapewnionego przez organizatora. Agent w IDE i agent chmurowy to osobne środowiska. Funkcje edytora mogą się różnić od CLI i od innych IDE. Polecenia i ustawienia narzędzi szybko się zmieniają, więc sprawdzaj je w aktualnej dokumentacji producenta.

Trener: Łukasz Matuszewski · [LinkedIn](https://www.linkedin.com/in/lukaszmatuszewski/) · [X](https://x.com/mrLumatic)
