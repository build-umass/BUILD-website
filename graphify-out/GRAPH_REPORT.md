# Graph Report - .  (2026-12-18)

## Corpus Check
- Large corpus: 120 files · ~711,852 words. Semantic extraction will be expensive (many Claude tokens). Consider running on a subfolder.

## Summary
- 478 nodes · 582 edges · 76 communities (37 shown, 39 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 10 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `b975851a`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- [[_COMMUNITY_ATS Pipeline and Candidate Profiles|ATS Pipeline and Candidate Profiles]]
- [[_COMMUNITY_Authentication and Application APIs|Authentication and Application APIs]]
- [[_COMMUNITY_Documented Stack and Branding|Documented Stack and Branding]]
- [[_COMMUNITY_Build Scripts and Tooling|Build Scripts and Tooling]]
- [[_COMMUNITY_ATS Email Delivery|ATS Email Delivery]]
- [[_COMMUNITY_Responsive Navigation|Responsive Navigation]]
- [[_COMMUNITY_Shared Layout and Public Pages|Shared Layout and Public Pages]]
- [[_COMMUNITY_TypeScript Compiler Settings|TypeScript Compiler Settings]]
- [[_COMMUNITY_Documented Stack and Branding|Documented Stack and Branding]]
- [[_COMMUNITY_Documented Application Management|Documented Application Management]]
- [[_COMMUNITY_Application Landing Components|Application Landing Components]]
- [[_COMMUNITY_Runtime Package Dependencies|Runtime Package Dependencies]]
- [[_COMMUNITY_Project Portfolio Components|Project Portfolio Components]]
- [[_COMMUNITY_Graphify knowledge graph|Graphify knowledge graph]]
- [[_COMMUNITY_Application Confirmation|Application Confirmation]]
- [[_COMMUNITY_Documented Stack and Branding|Documented Stack and Branding]]
- [[_COMMUNITY_Authentication and Application APIs|Authentication and Application APIs]]
- [[_COMMUNITY_Application Roles and FAQs|Application Roles and FAQs]]
- [[_COMMUNITY_Contact Email Endpoint|Contact Email Endpoint]]
- [[_COMMUNITY_Dell Brand Assets|Dell Brand Assets]]
- [[_COMMUNITY_Amherst Ballet Website|Amherst Ballet Website]]
- [[_COMMUNITY_Campus Connect Onboarding|Campus Connect Onboarding]]
- [[_COMMUNITY_EliteCode Interview Practice|EliteCode Interview Practice]]
- [[_COMMUNITY_IUCG Article Preview|IUCG Article Preview]]
- [[_COMMUNITY_IUCG Insights Search|IUCG Insights Search]]
- [[_COMMUNITY_Kapok Event Map|Kapok Event Map]]
- [[_COMMUNITY_Lobster Business Locator|Lobster Business Locator]]
- [[_COMMUNITY_MASSPIRG Campaign Design|MASSPIRG Campaign Design]]
- [[_COMMUNITY_Debt Free Future Campaign|Debt Free Future Campaign]]
- [[_COMMUNITY_Undergraduate Law Review|Undergraduate Law Review]]
- [[_COMMUNITY_Cycle Tracking Interface|Cycle Tracking Interface]]
- [[_COMMUNITY_Student Bridges Programs|Student Bridges Programs]]
- [[_COMMUNITY_UMass Photo Website|UMass Photo Website]]
- [[_COMMUNITY_Upward Bound Programs|Upward Bound Programs]]
- [[_COMMUNITY_Next.js Configuration|Next.js Configuration]]
- [[_COMMUNITY_BUILD Community Photograph|BUILD Community Photograph]]
- [[_COMMUNITY_Companionship Illustration|Companionship Illustration]]
- [[_COMMUNITY_Consulting Analytics Illustration|Consulting Analytics Illustration]]
- [[_COMMUNITY_Informal Conversation Illustration|Informal Conversation Illustration]]
- [[_COMMUNITY_Data Analytics Illustration|Data Analytics Illustration]]
- [[_COMMUNITY_Personal Growth Illustration|Personal Growth Illustration]]
- [[_COMMUNITY_Laptop Work Illustration|Laptop Work Illustration]]
- [[_COMMUNITY_Group Conversation Illustration|Group Conversation Illustration]]
- [[_COMMUNITY_Questions Illustration|Questions Illustration]]
- [[_COMMUNITY_Office Work Illustration|Office Work Illustration]]
- [[_COMMUNITY_Mobile Application Illustration|Mobile Application Illustration]]
- [[_COMMUNITY_Teamwork Illustration|Teamwork Illustration]]
- [[_COMMUNITY_Web Development Illustration|Web Development Illustration]]
- [[_COMMUNITY_Amazon Brand Assets|Amazon Brand Assets]]
- [[_COMMUNITY_Blue Cross Brand Assets|Blue Cross Brand Assets]]
- [[_COMMUNITY_Cisco Brand Assets|Cisco Brand Assets]]
- [[_COMMUNITY_Elastic Brand Assets|Elastic Brand Assets]]
- [[_COMMUNITY_Fidelity Brand Assets|Fidelity Brand Assets]]
- [[_COMMUNITY_Google Brand Assets|Google Brand Assets]]
- [[_COMMUNITY_Liberty Mutual Brand Assets|Liberty Mutual Brand Assets]]
- [[_COMMUNITY_MassMutual Brand Assets|MassMutual Brand Assets]]
- [[_COMMUNITY_Mastercard Brand Assets|Mastercard Brand Assets]]
- [[_COMMUNITY_Meta Brand Assets|Meta Brand Assets]]
- [[_COMMUNITY_Authentication Session Types|Authentication Session Types]]
- [[_COMMUNITY_Tailwind Theme Configuration|Tailwind Theme Configuration]]
- [[_COMMUNITY_Microsoft Logo|Microsoft Logo]]
- [[_COMMUNITY_Pratt Whitney Logo|Pratt Whitney Logo]]
- [[_COMMUNITY_Tanium Logo|Tanium Logo]]
- [[_COMMUNITY_Uber Logo|Uber Logo]]
- [[_COMMUNITY_Visa Logo Assets|Visa Logo Assets]]
- [[_COMMUNITY_Profile Avatar Placeholder|Profile Avatar Placeholder]]
- [[_COMMUNITY_AIS Project Logo|AIS Project Logo]]
- [[_COMMUNITY_Kapok Project Logo|Kapok Project Logo]]
- [[_COMMUNITY_STEMPLORE Project Logo|STEMPLORE Project Logo]]
- [[_COMMUNITY_UMass Fitness Logo|UMass Fitness Logo]]
- [[_COMMUNITY_Decorative Square Background|Decorative Square Background]]
- [[_COMMUNITY_Future Admin Users|Future Admin Users]]

## God Nodes (most connected - your core abstractions)
1. `BUILD UMass Website` - 26 edges
2. `compilerOptions` - 16 edges
3. `PageLink` - 11 edges
4. `Email configuration` - 11 edges
5. `Admin Dashboard` - 10 edges
6. `scripts` - 8 edges
7. `Applicant tracking system` - 8 edges
8. `deliverCandidateEmail()` - 7 edges
9. `JumbotronHeader()` - 7 edges
10. `authOptions` - 7 edges

## Surprising Connections (you probably didn't know these)
- `EmailCandidate` --references--> `CandidateRole`  [EXTRACTED]
  database/db/models/ats-email.ts → src/types/ats.ts
- `handler()` --calls--> `sendApplicationConfirmation()`  [EXTRACTED]
  src/pages/api/applications/product-manager.ts → database/db/models/ats-email.ts
- `handler()` --calls--> `sendApplicationConfirmation()`  [EXTRACTED]
  src/pages/api/applications/software-developer.ts → database/db/models/ats-email.ts
- `Applicant tracking system` --references--> `Admin Dashboard`  [EXTRACTED]
  docs/ats.md → README.md
- `Email configuration` --references--> `RESEND_API_KEY`  [EXTRACTED]
  docs/ats.md → README.md

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Application Management** — readme_application_system, readme_admin_dashboard, readme_application_status, readme_waitlist [EXTRACTED 1.00]

## Communities (76 total, 39 thin omitted)

### Community 0 - "ATS Pipeline and Candidate Profiles"
Cohesion: 0.11
Nodes (28): answerLabel(), CandidateFilters, candidateKey(), displayAnswer(), EMPTY_FILTERS, HOURS_PER_WEEK_LABELS, matchesCandidate(), safeResumeUrl() (+20 more)

### Community 1 - "Authentication and Application APIs"
Cohesion: 0.08
Nodes (10): candidateUpdateSchema, listCandidates(), score, toCandidate(), updateCandidate(), CreateProductManagerInput, CreateWaitlistInput, globalForPrisma (+2 more)

### Community 2 - "Documented Stack and Branding"
Cohesion: 0.07
Nodes (33): ADMIN_PASSWORD, API Routes, BUILD UMass Brand Guidelines, BUILD Red #dc2626, BUILD UMass, BUILD UMass Website, Contact Form, Database Schema (+25 more)

### Community 3 - "Build Scripts and Tooling"
Cohesion: 0.06
Nodes (32): devDependencies, autoprefixer, dotenv, eslint, eslint-config-next, postcss, prettier, prisma (+24 more)

### Community 4 - "ATS Email Delivery"
Cohesion: 0.12
Nodes (25): deliverCandidateEmail(), DeliveryKind, DeliveryResult, EmailCandidate, emailTemplateSchema, emailTemplatesSchema, getDefaultEmailTemplates(), getEmailTemplates() (+17 more)

### Community 5 - "Responsive Navigation"
Cohesion: 0.14
Nodes (17): Navbar(), NavbarLg(), NavbarLgProps, NavbarLink(), NavbarLinkProps, NavbarMenu(), NavbarMenuProps, NavbarMenuItemProps (+9 more)

### Community 6 - "Shared Layout and Public Pages"
Cohesion: 0.12
Nodes (7): CompanyLogo, CompanyLogos(), Footer(), JumbotronHeader(), JumbotronHeaderProps, MainLayout(), Home()

### Community 7 - "TypeScript Compiler Settings"
Cohesion: 0.10
Nodes (19): compilerOptions, allowJs, esModuleInterop, incremental, isolatedModules, jsx, lib, module (+11 more)

### Community 8 - "Documented Stack and Branding"
Cohesion: 0.12
Nodes (19): docs/ats.md, Applicant tracking system, ATS Automated Tests, ATS PostgreSQL Migration, ATS Seed Fixtures, ATS_TEST_DATABASE_URL, Candidate Profile, Column Filters (+11 more)

### Community 9 - "Documented Application Management"
Cohesion: 0.19
Nodes (17): Admin Dashboard, GET /api/admin/data, DELETE /api/admin/delete, GET/POST /api/admin/status, Application Status, GET /api/applications/status, application_status Table, Application System (+9 more)

### Community 10 - "Application Landing Components"
Cohesion: 0.15
Nodes (7): ApplicationCardProps, ClosedApplicationsCard(), ClosedApplicationsCardProps, LookForCard(), LookForCardProps, WaitlistModalProps, FAQ

### Community 11 - "Runtime Package Dependencies"
Cohesion: 0.14
Nodes (14): dependencies, axios, bcryptjs, clsx, lucide-react, next, next-auth, @prisma/client (+6 more)

### Community 12 - "Project Portfolio Components"
Cohesion: 0.27
Nodes (7): ProjectCardProps, ProjectModal(), ProjectModalProps, categories, ProjectData, ProjectMember, projects

### Community 13 - "Graphify knowledge graph"
Cohesion: 0.20
Nodes (9): Freshness and limitations, Full Corpus Rebuild, Graphify Interactive Export, Graphify knowledge graph, Next.js Agent Rules, Next.js Upgrade Reminders, Query commands, Reference files (+1 more)

### Community 14 - "Application Confirmation"
Cohesion: 0.29
Nodes (10): Application Confirmation, ATS Email Delivery Ledger, ATS_FROM_EMAIL, Email configuration, Failed Email Retry, Resend Idempotency Keys, Resend Local Delivery Test, Role-Specific Email Templates (+2 more)

### Community 15 - "Documented Stack and Branding"
Cohesion: 0.25
Nodes (8): 1. Install Dependencies, 2. Configure Environment Variables, 3. Generate Prisma Client, 4. Push Database Schema, 5. Start Development Server, Node.js 24 LTS, Prerequisites, Quick Start

### Community 17 - "Application Roles and FAQs"
Cohesion: 0.40
Nodes (4): faqs, lookingFor, Role, roles

### Community 18 - "Contact Email Endpoint"
Cohesion: 0.67
Nodes (3): ContactForm, handler(), isValidEmail()

### Community 19 - "Dell Brand Assets"
Cohesion: 0.67
Nodes (3): Dell, Dell Technologies, Dell Technologies logo

### Community 20 - "Amherst Ballet Website"
Cohesion: 0.67
Nodes (3): Amherst Ballet season information website, Navigation and donation button, Season and class information

### Community 21 - "Campus Connect Onboarding"
Cohesion: 0.67
Nodes (3): Campus Connect mobile app screens, Shop or service business onboarding, Sign in and account creation

### Community 22 - "EliteCode Interview Practice"
Cohesion: 0.67
Nodes (3): Gamified coding interview practice, EliteCode coding interview landing page, Join the Waitlist call to action

### Community 23 - "IUCG Article Preview"
Cohesion: 0.67
Nodes (3): Article preview overlay, Card grid with dog placeholders, IUCG article overlay prototype

### Community 24 - "IUCG Insights Search"
Cohesion: 0.67
Nodes (3): Article search and relevance sorting, IUCG Insights publishing website, Topic and industry filtering

### Community 25 - "Kapok Event Map"
Cohesion: 0.67
Nodes (3): Bottom navigation icons, Event search on a map, Kapok event map mobile app screenshot

### Community 26 - "Lobster Business Locator"
Cohesion: 0.67
Nodes (3): Business detail and directions, Lobster restaurant and dealer map app, Map location pins and search

### Community 27 - "MASSPIRG Campaign Design"
Cohesion: 0.67
Nodes (3): Campaign cards with hover detail, Get involved call to action, MASSPIRG campaign page design

### Community 28 - "Debt Free Future Campaign"
Cohesion: 0.67
Nodes (3): Free public college and debt cancellation, Debt Free Future campaign website, Interactive Massachusetts map

### Community 29 - "Undergraduate Law Review"
Cohesion: 0.67
Nodes (3): UMass Undergraduate Law Review website, Lady Justice hero image, Law review articles and submissions

### Community 30 - "Cycle Tracking Interface"
Cohesion: 0.67
Nodes (3): Cycle day calendar, Flow and mood logging, Menstrual cycle tracking mobile interface

### Community 31 - "Student Bridges Programs"
Cohesion: 0.67
Nodes (3): Academic courses and community events, Student Bridges Programs and Events website, Virtual program cards

### Community 32 - "UMass Photo Website"
Cohesion: 0.67
Nodes (3): About and executive board sections, Campus photo banner, UMass Photo organization website

### Community 33 - "Upward Bound Programs"
Cohesion: 0.67
Nodes (3): Upward Bound program website, Student program benefits, Year-round development and expectations

## Knowledge Gaps
- **221 isolated node(s):** `roles`, `kinds`, `placeholders`, `DeliveryKind`, `DeliveryResult` (+216 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **39 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Email configuration` connect `Application Confirmation` to `Documented Stack and Branding`, `Documented Stack and Branding`?**
  _High betweenness centrality (0.094) - this node is a cross-community bridge._
- **Why does `Failed Email Retry` connect `Application Confirmation` to `ATS Email Delivery`?**
  _High betweenness centrality (0.091) - this node is a cross-community bridge._
- **What connects `roles`, `kinds`, `placeholders` to the rest of the system?**
  _230 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `ATS Pipeline and Candidate Profiles` be split into smaller, more focused modules?**
  _Cohesion score 0.10510510510510511 - nodes in this community are weakly interconnected._
- **Should `Authentication and Application APIs` be split into smaller, more focused modules?**
  _Cohesion score 0.07899159663865546 - nodes in this community are weakly interconnected._
- **Should `Documented Stack and Branding` be split into smaller, more focused modules?**
  _Cohesion score 0.07130124777183601 - nodes in this community are weakly interconnected._
- **Should `Build Scripts and Tooling` be split into smaller, more focused modules?**
  _Cohesion score 0.06060606060606061 - nodes in this community are weakly interconnected._