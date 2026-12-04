#!/usr/bin/env bash
# شغّله إنت بعد `gh auth login`. بيعمل repo (Private) + labels + milestones + issues.
# Run once. Safe to re-run for labels (uses --force); issues/milestones will duplicate if re-run.
set -euo pipefail
REPO="${REPO:-safha-reader}"          # هيتعمل تحت حسابك
OWNER="$(gh api user -q .login)"
FULL="$OWNER/$REPO"

# 1) Repo (Private) + أول push
if ! gh repo view "$FULL" >/dev/null 2>&1; then
  gh repo create "$FULL" --private --source=. --remote=origin --push
fi

# 2) Labels
mk() { gh label create "$1" --color "$2" --description "${3:-}" --repo "$FULL" --force; }
mk type:feature 1d76db; mk type:bug d73a4a; mk type:chore cfd3d7
mk area:reader 0e8a16; mk area:library 5319e7; mk area:storage fbca04
mk area:android 3ddc84; mk area:privacy b60205
mk priority:P0 b60205; mk priority:P1 d93f0b; mk priority:P2 fbca04
mk needs-device-test ededed "لازم يتجرّب على تليفون حقيقي"

# 3) Milestones M0..M9 (= Batches)
for i in 0 1 2 3 4 5 6 7 8 9; do
  gh api "repos/$FULL/milestones" -f title="M$i" -f description="Batch $i" >/dev/null
done

# 4) Issues (Batches 0-4 من الـ prompt؛ 5-9 تتضاف لما نحدد تفاصيلهم)
iss() { gh issue create --repo "$FULL" --title "$1" --milestone "$2" --label "$3" --body "$4"; }
iss "Batch 0: Skeleton, CI, repo setup" M0 "type:chore,area:android,priority:P0" \
 "Vite+TS+Capacitor يبني ويفتح Hello. CI أخضر. الـ APK مفيهوش INTERNET."
iss "Batch 1: Kotlin file-access plugin (SAF + persistable URI)" M1 "type:feature,area:android,area:storage,priority:P0,needs-device-test" \
 "pickPdf/pickPdfs/pickFolder + takePersistableUriPermission، listPdfsInTree، checkAccess، نسخ لـ cache (LRU) بدون Base64 كامل."
iss "Batch 1: Library screen + SQLite + fingerprint + migrations" M1 "type:feature,area:library,area:storage,priority:P0" \
 "إضافة كتاب، حفظ بـ fingerprint، migrations مرقّمة. ملف محذوف = 'الملف مش موجود' + relink."
iss "Batch 2: Reader core (pdf.js virtualized, zoom, paged/continuous, dark, immersive)" M2 "type:feature,area:reader,priority:P0,needs-device-test" \
 "كتاب 300 صفحة سلس، 500+ مايكراشش، memory ثابتة بعد 200 صفحة. سجّل fps/memory في الـ PR. قرار Option A/B."
iss "Batch 3: Resume + TOC + progress" M3 "type:feature,area:reader,priority:P0,needs-device-test" \
 "Auto-save (debounce 1.5s + pause)، resume دقيق، TOC nested، furthest_page و%."
iss "Batch 4: Full archive + History" M4 "type:feature,area:library,priority:P1,needs-device-test" \
 "كروت كاملة، sort/filter، start_date/finished، sessions + History + Clear history (idle cutoff 60s)."

echo "Done: https://github.com/$FULL"
echo "Board (اختياري، محتاج scope project): gh auth refresh -s project && gh project create --owner $OWNER --title 'Safha'"
echo "حماية main: Settings > Branches (أو gh api) — squash merge فقط."
