/**
 * The fixed words of the export files in Arabic, keyed by the English text the writers pass to the labeller (`lang.ts`).
 * DRAFTED ARABIC: needs native review (decision list in docs/PROGRESS.md). A test (`tests/unit/exports/arabic.test.ts`)
 * checks that every text a writer passes to `L(...)` is here, and that nothing here is unused.
 */
export const LABELS_AR: Record<string, string> = {
  // answers and states
  Yes: "نعم",
  No: "لا",
  GREEN: "أخضر",
  AMBER: "برتقالي",
  RED: "أحمر",
  "Not tracked yet": "لم تبدأ المتابعة بعد",
  "No baseline yet": "لا يوجد خط أساس بعد",

  // activity kinds and statuses
  Group: "مجموعة",
  Task: "مهمة",
  Milestone: "معلم",
  "Approval gate": "بوابة اعتماد",
  "Level of effort": "مستوى الجهد",
  Buffer: "احتياطي",
  "Not started": "لم يبدأ",
  "In progress": "قيد التنفيذ",
  Blocked: "متوقف",
  Done: "مكتمل",
  Pending: "قيد الانتظار",
  Approved: "موافَق عليه",
  Rejected: "مرفوض",
  Withdrawn: "مسحوب",

  // stakeholders, risks, communication
  "manage closely": "إدارة وثيقة",
  "keep satisfied": "إبقاء راضياً",
  "keep informed": "إبقاء مطلعاً",
  monitor: "مراقبة",
  supporter: "داعم",
  neutral: "محايد",
  resistant: "معارض",
  Scope: "النطاق",
  Schedule: "الجدول الزمني",
  Cost: "التكلفة",
  Quality: "الجودة",
  Resource: "الموارد",
  Stakeholder: "صاحب المصلحة",
  Technical: "تقني",
  External: "خارجي",
  Compliance: "الامتثال",
  Avoid: "تجنّب",
  Mitigate: "تخفيف",
  Transfer: "نقل",
  Accept: "قبول",
  Exploit: "استغلال",
  Open: "مفتوح",
  Mitigating: "قيد التخفيف",
  Closed: "مغلق",
  Draft: "مسودة",
  Planning: "قيد التخطيط",
  Baselined: "معتمد بخط أساس",
  Executing: "قيد التنفيذ",
  Occurred: "وقع",
  Low: "منخفض",
  Medium: "متوسط",
  High: "مرتفع",
  Critical: "حرج",
  Daily: "يومياً",
  Weekly: "أسبوعياً",
  "Bi-weekly": "كل أسبوعين",
  Monthly: "شهرياً",
  "At each milestone": "عند كل معلم",
  "At each gate": "عند كل بوابة",
  Once: "مرة واحدة",
  "As needed": "عند الحاجة",

  // sheet names (31 characters at most)
  Timeline: "الجدول الزمني العام",
  "WBS & Schedule": "الهيكل والجدول",
  Stakeholders: "أصحاب المصلحة",
  RACI: "مصفوفة RACI",
  Risks: "المخاطر",
  "Communication Plan": "خطة التواصل",
  Milestones: "المعالم",
  "Change Log": "سجل التغييرات",
  About: "حول المشروع",

  // schedule columns
  WBS: "الهيكل",
  Activity: "النشاط",
  Workstream: "مسار العمل",
  Type: "النوع",
  Status: "الحالة",
  "% complete": "نسبة الإنجاز %",
  "Duration (working days)": "المدة (أيام عمل)",
  "Planned start": "البداية المخططة",
  "Planned finish": "النهاية المخططة",
  "Baseline start": "بداية خط الأساس",
  "Baseline finish": "نهاية خط الأساس",
  "Forecast finish": "النهاية المتوقعة",
  "Actual start": "البداية الفعلية",
  "Actual finish": "النهاية الفعلية",
  Predecessors: "الأنشطة السابقة",
  "Start no earlier than": "لا تبدأ قبل",
  "Event day": "يوم الفعالية",
  "Fixed date": "تاريخ ثابت",
  "Owner role": "دور المالك",
  "Assigned to": "مُسنَد إلى",
  Approver: "المعتمِد",
  "Project contingency buffer (end of project)": "احتياطي طوارئ المشروع (نهاية المشروع)",

  // stakeholders columns
  "Power (1-5)": "القوة (1-5)",
  "Interest (1-5)": "الاهتمام (1-5)",
  Quadrant: "الربع",
  Attitude: "الموقف",
  Concerns: "المخاوف",
  "Engagement strategy": "استراتيجية المشاركة",
  Email: "البريد الإلكتروني",
  Role: "الدور",

  // risks columns
  Risk: "الخطر",
  Description: "الوصف",
  Category: "الفئة",
  Cause: "السبب",
  "Likelihood (1-5)": "الاحتمال (1-5)",
  "Impact (1-5)": "الأثر (1-5)",
  Score: "الدرجة",
  Level: "المستوى",
  Strategy: "الاستراتيجية",
  "Mitigation actions": "إجراءات التخفيف",
  Trigger: "المُحفِّز",

  // communication columns
  Audience: "الجمهور",
  "Information needed": "المعلومات المطلوبة",
  Format: "الصيغة",
  Frequency: "التكرار",
  Channel: "القناة",
  "Recurring meeting": "اجتماع دوري",

  // milestones columns
  "Milestone or gate": "المعلم أو البوابة",
  "Planned date": "التاريخ المخطط",
  "Baseline date": "تاريخ خط الأساس",
  "Forecast date": "التاريخ المتوقع",
  "Variance vs baseline (working days)": "الانحراف عن خط الأساس (أيام عمل)",

  // change log columns
  Request: "الطلب",
  Title: "العنوان",
  "Raised by": "رفعه",
  "Raised on": "تاريخ الرفع",
  "Decided by": "قرّره",
  "Decided on": "تاريخ القرار",
  Reason: "السبب",
  "Decision comment": "تعليق القرار",
  "Baseline version created": "نسخة خط الأساس المنشأة",
  "Based on baseline version": "مبني على نسخة خط الأساس",
  "Finish before": "النهاية قبل",
  "Finish after": "النهاية بعد",
  "Finish shift (working days)": "إزاحة النهاية (أيام عمل)",
  "Activities added": "الأنشطة المضافة",
  "Activities removed": "الأنشطة المحذوفة",
  "Stakeholders changed": "أصحاب المصلحة المتغيرون",
  "RACI assignments changed": "تكليفات RACI المتغيرة",
  "Approved by the person who raised it": "اعتمدها من رفعها",
  "Self-approval justification": "مبرر الاعتماد الذاتي",
  "Missed-finish acknowledgement": "إقرار تفويت النهاية",
  Changes: "التغييرات",

  // timeline rows
  Item: "البند",
  Date: "التاريخ",
  Note: "ملاحظة",
  "Earliest day work can start": "أبكر يوم يمكن أن يبدأ فيه العمل",
  Event: "الفعالية",
  "Go-live / deadline date": "تاريخ الإطلاق / الموعد النهائي",
  "Event start": "بداية الفعالية",
  "Event finish": "نهاية الفعالية",
  "Go-live / deadline date start": "بداية تاريخ الإطلاق / الموعد النهائي",
  "Go-live / deadline date finish": "نهاية تاريخ الإطلاق / الموعد النهائي",
  "{n} days": "{n} أيام",
  "Held to this day, even if it is a weekend day or a holiday":
    "مرتبط بهذا اليوم حتى لو كان عطلة أسبوعية أو رسمية",
  "Date flexible": "التاريخ مرن",
  "Yes: the date can move": "نعم: يمكن تحريك التاريخ",
  "No: the plan has to fit the date": "لا: يجب أن تناسب الخطة التاريخ",
  "No fixed date: the finish is calculated": "لا يوجد تاريخ ثابت: تُحسب النهاية",
  "Preparation (working days)": "التحضير (أيام عمل)",
  "Requested finish": "النهاية المطلوبة",
  "Last activity finishes": "ينتهي آخر نشاط في",
  "Includes the contingency buffer": "يشمل احتياطي الطوارئ",
  "Contingency buffer": "احتياطي الطوارئ",

  // About sheet
  Project: "المشروع",
  Organization: "المؤسسة",
  "Project manager": "مدير المشروع",
  "Export date": "تاريخ التصدير",
  "Baseline version": "نسخة خط الأساس",
  "Project status": "حالة المشروع",
  Start: "البداية",
  "Preparation needs (working days)": "احتياج التحضير (أيام عمل)",
  "Preparation needs with contingency (working days)": "احتياج التحضير مع الاحتياطي (أيام عمل)",
  "Available before Event Day 1 (working days)": "المتاح قبل اليوم الأول للفعالية (أيام عمل)",
  "Ready in time": "جاهز في الوقت المناسب",
  "What these count": "ما الذي تحسبه هذه الأرقام",
  "Schedule health (RAG)": "صحة الجدول (RAG)",
  "Schedule Performance Index": "مؤشر أداء الجدول",
  "Overall progress (%)": "التقدم الكلي (%)",
  "Change requests": "طلبات التغيير",
  "{n} in the Change Log sheet (all statuses)": "{n} في ورقة سجل التغييرات (جميع الحالات)",

  // PDF
  "Baseline v{n}": "خط الأساس v{n}",
  "Exported {date}": "تاريخ التصدير {date}",
  Page: "صفحة",
  "Nothing to list.": "لا شيء لعرضه.",
  "Not set": "غير محدد",
  "Project plan": "خطة المشروع",
  "Version {n}": "النسخة {n}",
  "Schedule health": "صحة الجدول",
  "Earliest start": "أبكر بداية",
  "None (finish calculated)": "لا يوجد (تُحسب النهاية)",
  "{start} to {finish} ({n} days)": "{start} إلى {finish} ({n} أيام)",
  "Charter summary": "ملخص ميثاق المشروع",
  Scale: "الحجم",
  Budget: "الميزانية",
  Purpose: "الغرض",
  "No description.": "لا يوجد وصف.",
  Constraints: "القيود",
  "None stated.": "لم يُذكر شيء.",
  Deliverables: "المخرجات",
  "and {n} more": "و{n} أخرى",
  "Work breakdown structure": "هيكل تقسيم العمل",
  " (milestone)": " (معلم)",
  " (approval gate)": " (بوابة اعتماد)",
  "Dates are working days on the project calendar. Baseline finish is from baseline version {v}.":
    "التواريخ أيام عمل على تقويم المشروع. نهاية خط الأساس من نسخة خط الأساس {v}.",
  "(none yet)": "(لا يوجد بعد)",
  Days: "الأيام",
  Finish: "النهاية",
  "Gantt snapshot": "لقطة مخطط جانت",
  "Gantt snapshot (continued)": "لقطة مخطط جانت (تابع)",
  "Blue bars are the plan, grey bars the baseline, red bars the critical path, diamonds milestones and gates. The orange line is the export date.":
    "الأعمدة الزرقاء هي الخطة، والرمادية خط الأساس، والحمراء المسار الحرج، والمعينات المعالم والبوابات. الخط البرتقالي هو تاريخ التصدير.",
  "Ext.": "خارجي",
  Power: "القوة",
  Interest: "الاهتمام",
  "RACI matrix": "مصفوفة RACI",
  "RACI matrix (continued)": "مصفوفة RACI (تابع)",
  "R responsible, A accountable (one per activity), C consulted, I informed.":
    "R مسؤول عن التنفيذ، A المُساءَل (واحد لكل نشاط)، C يُستشار، I يُبلَّغ.",
  "Risk register": "سجل المخاطر",
  L: "ح",
  I: "أ",
  Mitigation: "التخفيف",
  Owner: "المالك",
  "Communication plan": "خطة التواصل",
  "Change log": "سجل التغييرات",
  "Approved change requests, each of which created a new baseline version. Rejected, withdrawn and pending requests are listed in the Excel export.":
    "طلبات التغيير المعتمدة، وقد أنشأ كل منها نسخة جديدة لخط الأساس. الطلبات المرفوضة والمسحوبة والمعلقة مدرجة في ملف Excel.",
  "No change requests have been approved.": "لم يُعتمد أي طلب تغيير.",
  "Approved by {by} on {date}, creating baseline version {v}. Raised by {raised} on {raisedOn}.":
    "اعتمده {by} بتاريخ {date}، وأنشأ نسخة خط الأساس {v}. رفعه {raised} بتاريخ {raisedOn}.",
  "n/a": "غير متاح",
  "Reason: {reason}": "السبب: {reason}",
  "Finish: {a} to {b} ({shift}).": "النهاية: من {a} إلى {b} ({shift}).",
  "no change": "بلا تغيير",
  "{n} working day later": "بعد {n} يوم عمل",
  "{n} working days later": "بعد {n} أيام عمل",
  "{n} working day earlier": "قبل {n} يوم عمل",
  "{n} working days earlier": "قبل {n} أيام عمل",
  " Activities: {a} added, {r} removed.": " الأنشطة: أُضيف {a}، وحُذف {r}.",
  " Stakeholders changed: {s}; RACI assignments changed: {r}.":
    " أصحاب المصلحة المتغيرون: {s}؛ تكليفات RACI المتغيرة: {r}.",
  "Approved by the person who raised it. Justification: {r}": "اعتمدها من رفعها. المبرر: {r}",
  "Finish date missed, acknowledged: {r}": "فُوّتت تاريخ النهاية، وتم الإقرار: {r}",

  // PowerPoint
  "Status report": "تقرير الحالة",
  "none yet": "لا يوجد بعد",
  "not tracked yet": "لم تبدأ المتابعة بعد",
  Progress: "التقدم",
  "{n}% complete": "{n}% مكتمل",
  "Executive summary": "الملخص التنفيذي",
  "RAG overview": "نظرة عامة على حالة RAG",
  "Milestone timeline": "الجدول الزمني للمعالم",
  "Progress by workstream": "التقدم حسب مسار العمل",
  "Top risks": "أهم المخاطر",
  "Decisions needed": "القرارات المطلوبة",
  "Next steps": "الخطوات التالية",
  "Overdue activities": "الأنشطة المتأخرة",
  "Forecast vs baseline": "المتوقع مقابل خط الأساس",
  Forecast: "المتوقع",
  "There are no upcoming milestones or gates.": "لا توجد معالم أو بوابات قادمة.",
  "The plan has no workstreams yet.": "لا تحتوي الخطة على مسارات عمل بعد.",
  "No owner": "بلا مالك",
  "Risk register is empty. Add the project's risks so this report can show the top ones.":
    "سجل المخاطر فارغ. أضف مخاطر المشروع ليعرض هذا التقرير أهمها.",
  "No decisions are waiting.": "لا توجد قرارات في الانتظار.",
  "not started": "لم يبدأ",
  "in progress": "قيد التنفيذ",
  blocked: "متوقف",
  done: "مكتمل",
  "Green: on track": "أخضر: على المسار",
  "Amber: at risk": "برتقالي: معرّض للخطر",
  "Red: off track": "أحمر: خارج المسار",

  // sentences the application writes from figures (src/lib/progress, status-facts, model, change-lines)
  "Event at risk: preparation finishes {days} after Event Day 1.":
    "الفعالية معرّضة للخطر: ينتهي التحضير بعد {days} من اليوم الأول للفعالية.",
  "Ready in time with {spare} to spare, but the contingency needs {needed}. Short by {short}.":
    "جاهز في الوقت المناسب مع فائض قدره {spare}، لكن الاحتياطي يحتاج إلى {needed} من أيام العمل. النقص: {short}.",
  "The preparation needs {needed} ({withc} with the contingency); {avail} are available before Event Day 1.":
    "يحتاج التحضير إلى {needed} ({withc} مع الاحتياطي)؛ والمتاح قبل اليوم الأول للفعالية {avail}.",
  "Ready in time: {spare} spare, {after} after contingency.":
    "جاهز في الوقت المناسب: فائض {spare}، و{after} بعد الاحتياطي.",
  "Counted from the earliest start (or from today, if that day has passed) to the day before Event Day 1, up to Go-Live Approval. The event days and the work after them (closing, survey, settlement) are not counted.":
    "تُحسب من أبكر بداية (أو من اليوم إذا كان ذلك اليوم قد مضى) حتى اليوم السابق لليوم الأول للفعالية، وحتى اعتماد الإطلاق. أيام الفعالية والأعمال التي تليها (الإغلاق والاستبيان والتسوية) غير محسوبة.",
  "The earliest start ({start}) has passed, so work is counted from today ({today}).":
    "مضى موعد أبكر بداية ({start})، لذلك يُحسب العمل من اليوم ({today}).",
  "event {date}": "الفعالية {date}",
  "event {start} to {finish}": "الفعالية من {start} إلى {finish}",
  "requested {date}": "المطلوب {date}",
  "No contingency buffer.": "لا يوجد احتياطي للطوارئ.",
  "{total} of contingency ({pct}% of the {of}): {parts}.":
    "{total} من الاحتياطي ({pct}% من {of}): {parts}.",
  "{total} of contingency ({pct}% of the {of}), all of it before {name}.":
    "{total} من الاحتياطي ({pct}% من {of})، كلها قبل {name}.",
  // After a baseline: what was set aside and what is left of it.
  "{total} of contingency set aside, {left} left": "خُصص للاحتياطي {total}، والمتبقي منها {left}",
  "{total} of contingency set aside, none left": "خُصص للاحتياطي {total}، ولم يبقَ منها شيء",
  "{lead}. Set aside as {pct}% of the {of}, all of it before {name}.":
    "{lead}. خُصص بنسبة {pct}% من {of}، كله قبل {name}.",
  "{lead}. Set aside as {pct}% of the {of}: {parts}.":
    "{lead}. خُصص بنسبة {pct}% من {of}: {parts}.",
  "with {n} carried at the end of the project as well, {start} to {finish}, where a lead-in did not lengthen the schedule":
    "ويُحمل {n} في نهاية المشروع أيضاً، من {start} إلى {finish}، حيث لم تُطِل المهلة قبل البوابة الجدول",
  "with {n} carried at the end of the project as well, where a lead-in did not lengthen the schedule":
    "ويُحمل {n} في نهاية المشروع أيضاً، حيث لم تُطِل المهلة قبل البوابة الجدول",
  "{n} that the fixed date leaves no room for, with {tail} carried at the end of the project, {start} to {finish}":
    "{n} لا يترك لها الموعد الثابت متسعاً، ويُحمل منها {tail} في نهاية المشروع، من {start} إلى {finish}",
  "{n} that the fixed date leaves no room for, with {tail} carried at the end of the project":
    "{n} لا يترك لها الموعد الثابت متسعاً، ويُحمل منها {tail} في نهاية المشروع",
  "{n} that the fixed date leaves no room for": "{n} لا يترك لها الموعد الثابت متسعاً",
  "critical path": "المسار الحرج",
  "preparation path": "مسار التحضير",
  "{n} before approval gates ({list})": "{n} قبل بوابات الاعتماد ({list})",
  "{days} before {name}": "{days} قبل {name}",
  "{n} at the end of the project, {start} to {finish}":
    "{n} في نهاية المشروع، من {start} إلى {finish}",
  "{n} at the end of the project": "{n} في نهاية المشروع",
  "Schedule performance is {spi} (below {limit}).": "أداء الجدول {spi} (أقل من {limit}).",
  "Schedule performance is {spi} (below {limit}). The forecast finish is still on the baseline.":
    "أداء الجدول {spi} (أقل من {limit}). ما زالت النهاية المتوقعة على خط الأساس.",
  "The forecast finish {forecast} is after the requested finish {requested}.":
    "النهاية المتوقعة {forecast} بعد النهاية المطلوبة {requested}.",
  "The forecast finish {forecast} is after the baseline finish {baseline}.":
    "النهاية المتوقعة {forecast} بعد نهاية خط الأساس {baseline}.",
  "The plan finishes on {finish}, {late} after the requested finish of {requested}.":
    "تنتهي الخطة في {finish}، أي بعد {late} من النهاية المطلوبة {requested}.",
  "The project is red until this is decided: move the date, add resources or time, or cut scope.":
    "يبقى المشروع أحمر حتى يُتخذ قرار: نقل الموعد، أو إضافة موارد أو وقت، أو تقليص النطاق.",
  'Change request #{n} "{title}" is waiting for a decision (finish {shift}).':
    'طلب التغيير رقم {n} "{title}" بانتظار القرار (النهاية {shift}).',
  unchanged: "دون تغيير",
  "{count} later": "بعد {count}",
  "{count} earlier": "قبل {count}",
  "Re-plan needs confirming: {message}": "إعادة الجدولة بحاجة إلى تأكيد: {message}",
  "{count} moved since the plan was last accepted: review and confirm the re-plan.":
    "{count} تغيّرت مواعيدها منذ آخر اعتماد للخطة: راجعوا إعادة الجدولة وأكدوها.",
  "The plan has {count} that must be fixed.": "في الخطة {count} يجب إصلاحها.",
  "{label}: choose who approves this gate.": "{label}: اختاروا من يعتمد هذه البوابة.",
  "Baseline blocker: {message}": "عائق أمام خط الأساس: {message}",
  "The plan has errors that must be fixed.": "في الخطة أخطاء يجب إصلاحها.",
  "The RACI matrix has gaps: every activity needs one accountable person and at least one responsible person.":
    "في مصفوفة RACI نواقص: يحتاج كل نشاط إلى شخص واحد مُساءَل وإلى شخص واحد على الأقل مسؤول عن التنفيذ.",
  "An approval gate has no approver chosen.": "لم يُحدد معتمِد لإحدى بوابات الاعتماد.",
  "There is no schedule yet.": "لا يوجد جدول زمني بعد.",
  "The schedule has a conflict that must be resolved.": "في الجدول الزمني تعارض يجب حله.",
  "The plan misses its finish date.": "الخطة تفوّت تاريخ النهاية.",
  "Activities have moved since the plan was last accepted: review and confirm the re-plan.":
    "تحركت أنشطة منذ آخر اعتماد للخطة: راجعوا إعادة الجدولة وأكدوها.",
  "The event dates are not set.": "لم تُحدد تواريخ الفعالية.",
  "The plan cannot be baselined yet.": "لا يمكن اعتماد خط الأساس للخطة بعد.",
  "The risk register is empty. A baseline freezes it as it is.":
    "سجل المخاطر فارغ. خط الأساس يثبّته كما هو.",
  "The communication plan is empty: nobody is told anything on a schedule.":
    "خطة التواصل فارغة: لا أحد يُبلَّغ بشيء وفق جدول.",
  "The charter has no budget.": "الميثاق بلا ميزانية.",
  "The charter lists no deliverables.": "الميثاق لا يذكر أي مخرجات.",
  'Critical risk "{title}" (score {score}) has no owner.':
    'الخطر الحرج "{title}" (الدرجة {score}) بلا مالك.',
  "Gate {code} {name} was due on {date} and is not approved.":
    "كان موعد البوابة {code} {name} في {date} ولم تُعتمد.",
  "on track": "يسير وفق الخطة",
  "at risk": "معرّض للخطر",
  "off track": "خارج المسار",
  baselined: "له خط أساس معتمد",
  "still being planned": "ما زال قيد التخطيط",
  "{project} is {state}": "المشروع {project} {state}",
  "{project} is {n}% complete.": "نسبة إنجاز المشروع {project} {n}%.",
  "The forecast finish is {date}, {variance}.": "النهاية المتوقعة هي {date}، {variance}.",
  "The forecast finish is {date}.": "النهاية المتوقعة هي {date}.",
  "on the baseline finish": "وفق نهاية خط الأساس",
  "{count} later than the baseline finish": "بعد نهاية خط الأساس بمقدار {count}",
  "{count} earlier than the baseline finish": "قبل نهاية خط الأساس بمقدار {count}",
  "The requested finish is {date}.": "النهاية المطلوبة هي {date}.",
  "The Schedule Performance Index is {spi}.": "مؤشر أداء الجدول هو {spi}.",
  "{count} is overdue.": "المتأخر: {count}.",
  "{count} are overdue.": "المتأخر: {count}.",
  "{count} complete: {names}.": "اكتمل {count}: {names}.",
  "{name} leads at {n}% complete.": "{name} في الصدارة بنسبة إنجاز {n}%.",
  "{count} approved so far.": "تم اعتماد {count} حتى الآن.",
  "Baseline version {v} is the reference for this report.":
    "نسخة خط الأساس {v} هي مرجع هذا التقرير.",
  "The risk register is empty.": "سجل المخاطر فارغ.",
  "Reach {code} {name}.": "بلوغ {code} {name}.",
  "Reach {code} {name} (overdue since {date}).": "بلوغ {code} {name} (متأخر منذ {date}).",
  "Reach {code} {name} by {date}.": "بلوغ {code} {name} بحلول {date}.",
  "Take the {count} listed on the previous slide.":
    "اتخاذ القرارات المدرجة في الشريحة السابقة ({count}).",
  "Clear the {count}.": "معالجة الأنشطة المتأخرة ({count}).",
  "Keep progress updates current so the forecast stays reliable.":
    "حافظوا على تحديث التقدم لتبقى التوقعات موثوقة.",
  "Needs {needed} ({withc} with contingency); {avail} available before Event Day 1":
    "يحتاج {needed} ({withc} مع الاحتياطي)؛ والمتاح قبل اليوم الأول للفعالية {avail}",
  "{days} ({tail} at the end: {start} to {finish})":
    "{days} ({tail} في النهاية: من {start} إلى {finish})",
  "On the baseline finish": "وفق نهاية خط الأساس",
  "{count} later than baseline": "بعد خط الأساس بمقدار {count}",
  "{count} earlier than baseline": "قبل خط الأساس بمقدار {count}",
  "status report": "تقرير الحالة",
  "Baseline version {v}": "نسخة خط الأساس {v}",
  "exported {date}": "صُدّر في {date}",
  "Summary source: {source}.": "مصدر الملخص: {source}.",
  "written by the AI from the facts in this report":
    "كتبه الذكاء الاصطناعي من الوقائع الواردة في هذا التقرير",
  "built from the facts without AI": "بُني من الوقائع دون ذكاء اصطناعي",
  "No work has started yet: the only workstream is at 0%.":
    "لم يبدأ أي عمل بعد: مسار العمل الوحيد عند 0%.",
  "No work has started yet: all {n} workstreams are at 0%.":
    "لم يبدأ أي عمل بعد: جميع مسارات العمل البالغ عددها {n} عند 0%.",
  "There are no open risks: the only risk in the register is closed.":
    "لا توجد مخاطر مفتوحة: الخطر الوحيد في السجل مغلق.",
  "There are no open risks: all {n} risks in the register are closed.":
    "لا توجد مخاطر مفتوحة: جميع المخاطر البالغ عددها {n} في السجل مغلقة.",
  "and {n} more (see the project's Changes tab and dashboard).":
    "و{n} أخرى (انظر تبويب التغييرات ولوحة المشروع).",
  "Facts behind this slide:": "الوقائع وراء هذه الشريحة:",
  "late plan": "خطة متأخرة",
  "change request": "طلب تغيير",
  "baseline blocker": "عائق أمام خط الأساس",
  "re-plan to confirm": "إعادة جدولة بانتظار التأكيد",
  "critical risk without owner": "خطر حرج بلا مالك",
  "overdue gate": "بوابة متأخرة",
  gate: "بوابة",
  milestone: "معلم",
  activity: "نشاط",
  'Add {kind} "{name}" ({code})': 'إضافة {kind} "{name}" ({code})',
  'Remove "{name}" ({code})': 'حذف "{name}" ({code})',
  " and {n} under it": " و{n} تحته",
  "Add link: {succ} waits for {pred} ({detail})": "إضافة رابط: {succ} ينتظر {pred} ({detail})",
  "Change link: {succ} waits for {pred} ({detail})": "تعديل رابط: {succ} ينتظر {pred} ({detail})",
  "{lag}d": "{lag} يوم",
  "Remove link: {succ} no longer waits for {pred}": "حذف رابط: {succ} لم يعد ينتظر {pred}",
  "Move the event from {a} - {b} to {c} - {d}": "نقل الفعالية من {a} - {b} إلى {c} - {d}",
  "Execution activities: {parts}": "أنشطة التنفيذ: {parts}",
  "add {list}": "إضافة {list}",
  "remove {list}": "حذف {list}",
  'Add stakeholder "{name}"': 'إضافة صاحب مصلحة "{name}"',
  " (linked to a user)": " (مرتبط بمستخدم)",
  'Edit stakeholder "{name}": {fields}': 'تعديل صاحب المصلحة "{name}": {fields}',
  name: "الاسم",
  role: "الدور",
  "internal/external": "داخلي/خارجي",
  power: "القوة",
  interest: "الاهتمام",
  attitude: "الموقف",
  concerns: "المخاوف",
  "engagement strategy": "استراتيجية المشاركة",
  "linked user": "المستخدم المرتبط",
  email: "البريد الإلكتروني",
  'Remove stakeholder "{name}"': 'حذف صاحب المصلحة "{name}"',
  "RACI: {name} is {letter} on {label}": "RACI: {name} هو {letter} في {label}",
  "RACI: {name} no longer has a role on {label}": "RACI: لم يعد لـ{name} دور في {label}",
  "Gate {label} is now approved by {name}": "البوابة {label} يعتمدها الآن {name}",
  "This changes who counts as the project sponsor, and so who can approve change requests.":
    "هذا يغيّر من يُعدّ راعي المشروع، وبالتالي من يستطيع اعتماد طلبات التغيير.",
  "Event conference": "مؤتمر أو فعالية",
  "Product launch": "إطلاق منتج",
  "Marketing campaign": "حملة تسويقية",
  "It implementation": "تنفيذ نظام معلومات",
  "Digital transformation": "التحول الرقمي",
  "Office relocation": "نقل المكاتب",
  "Process improvement": "تحسين العمليات",
  "Organizational change": "التغيير المؤسسي",
  "Procurement onboarding": "التعاقد والتهيئة مع المورّدين",
  "Construction fitout": "أعمال التشطيب والإنشاء",
  "Training program": "برنامج تدريب",
  "Ma integration": "دمج الاستحواذ",
  Custom: "مخصص",
  Small: "صغير",
  Large: "كبير",
  Enterprise: "على مستوى المؤسسة",
  // ---- sentences written by services and rules, said again on Arabic screens (src/lib/screen-text.ts)
  "Reduce contingency to fit": "تقليص احتياطي الطوارئ ليتسع الوقت",
  "Keep the plan and the date, and set aside only as much contingency as the time you have allows.":
    "أبقِ الخطة والتاريخ كما هما، وخصّص من احتياطي الطوارئ بقدر ما يسمح به الوقت المتاح فقط.",
  "Less room for delay: the preparation is in time, but a slip in it will reach the event's first day sooner.":
    "هامش التأخير أقل: التحضير في موعده، لكن أي انزلاق فيه سيبلغ اليوم الأول للفعالية أسرع.",
  "Start earlier": "البدء أبكر",
  "Begin work earlier than the earliest start you gave, so the preparation has the time it needs.":
    "ابدأ العمل قبل أبكر بداية حددتها، ليحصل التحضير على الوقت الذي يحتاجه.",
  "Only possible if the team, the budget and the approvals really are available earlier. Confirm this before applying.":
    "ممكن فقط إذا كان الفريق والميزانية والموافقات متاحة فعلاً في وقت أبكر. تأكد من ذلك قبل التطبيق.",
  "Extend the finish date": "تمديد تاريخ النهاية",
  "Keep the scope and the plan as they are and move the finish date to when the schedule actually finishes.":
    "أبقِ النطاق والخطة كما هما وانقل تاريخ النهاية إلى الموعد الذي ينتهي فيه الجدول فعلاً.",
  "The project ends later than requested. Check that the later date still works for the business.":
    "ينتهي المشروع بعد الموعد المطلوب. تحقق من أن التاريخ اللاحق ما زال مناسباً للعمل.",
  "Increase parallelization": "زيادة تنفيذ الأعمال بالتوازي",
  "Let selected tasks on the critical path start while the task before them is half done, instead of waiting for it to finish.":
    "دع مهام مختارة على المسار الحرج تبدأ والمهمة التي قبلها في منتصفها، بدلاً من انتظار انتهائها.",
  "Overlapping work needs the team to start before the earlier task is complete. Check the tasks really can overlap; rework risk goes up.":
    "تداخل الأعمال يتطلب أن يبدأ الفريق قبل اكتمال المهمة السابقة. تحقق من أن المهام تقبل التداخل فعلاً؛ خطر إعادة العمل يرتفع.",
  "Reduce scope": "تقليص النطاق",
  "Leave out selected critical-path work that is not a standard PMBOK item, to be done later or not at all.":
    "استبعد أعمالاً مختارة على المسار الحرج ليست من بنود PMBOK القياسية، لتُنفَّذ لاحقاً أو لا تُنفَّذ.",
  "Removes deliverables from this project. Agree the cut with the sponsor before applying; the activities are deleted from the plan.":
    "يحذف مخرجات من هذا المشروع. اتفق على الحذف مع الراعي قبل التطبيق؛ تُحذف الأنشطة من الخطة.",
  "Add resources": "إضافة موارد",
  "Shorten selected critical-path tasks by putting more people on them.":
    "قصّر مهام مختارة على المسار الحرج بتخصيص عدد أكبر من الأشخاص لها.",
  "More people cost more and add coordination overhead; shorter tasks rarely scale perfectly. Check the budget and availability.":
    "زيادة الأشخاص تزيد التكلفة وعبء التنسيق؛ وتقصير المهام قلّما يتناسب تماماً مع عدد الأشخاص. تحقق من الميزانية والتوافر.",
  "Remove the buffer": "إزالة الاحتياطي",
  "Drop the contingency time that is built into the schedule before the approval gates.":
    "أزل وقت الطوارئ المدرج في الجدول قبل بوابات الاعتماد.",
  "Drop the contingency time that is held in the schedule before Go-Live Approval.":
    "أزل وقت الطوارئ المحجوز في الجدول قبل اعتماد الإطلاق.",
  "There is no contingency left: any delay moves the finish date. This is the riskiest way to make the date.":
    "لا يبقى أي احتياطي: أي تأخير يحرّك تاريخ النهاية. هذه أخطر طريقة لبلوغ التاريخ.",
  "Move the event later": "تأخير الفعالية",
  "Everything fixed to the event date (venue, speakers, bookings, invitations) has to move with it.":
    "كل ما هو مرتبط بتاريخ الفعالية (الموقع، المتحدثون، الحجوزات، الدعوات) يجب أن ينتقل معه.",
  "Set the earliest start and the event dates in the timeline step first.":
    "حدّد أولاً أبكر بداية وتواريخ الفعالية في خطوة الجدول الزمني العام.",
  "The plan has no activities yet. Generate the work breakdown first.":
    "لا توجد أنشطة في الخطة بعد. ولّد هيكل العمل أولاً.",
  "The organization has no working calendar.": "ليس للمؤسسة تقويم عمل.",
  "The plan cannot be scheduled": "تعذّرت جدولة الخطة",
  "100% complete, so the status is Done.": "نسبة الإنجاز 100%، فالحالة «مكتمل».",
  "Done work is 100% complete.": "العمل المكتمل نسبة إنجازه 100%.",
  "Work has been done, so the status is In progress.": "أُنجز عمل، فالحالة «قيد التنفيذ».",
  "Choose a status.": "اختر حالة.",
  "Percent complete must be a whole number from 0 to 100.":
    "نسبة الإنجاز يجب أن تكون عدداً صحيحاً من 0 إلى 100.",
  "A milestone or gate is either done (100%) or not (0%).":
    "المعلم أو البوابة إما مكتمل (100%) أو غير مكتمل (0%).",
  "A milestone or gate is either done or not started.": "المعلم أو البوابة إما مكتمل أو لم يبدأ.",
  "The finish cannot be before the start.": "لا يمكن أن تسبق النهاية البداية.",
  "Change control starts once the project has a baseline. Until then, edit the plan in the wizard.":
    "يبدأ ضبط التغييرات بعد أن يكون للمشروع خط أساس. حتى ذلك الحين عدّل الخطة في المعالج.",
  "Only people who can edit the project can raise a change request.":
    "لا يرفع طلب تغيير إلا من يستطيع تعديل المشروع.",
  "Only the project sponsor or an Org Admin can decide a change request.":
    "لا يبتّ في طلب التغيير إلا راعي المشروع أو مسؤول المؤسسة.",
  "You raised this request, so someone else has to approve it.":
    "أنت من رفع هذا الطلب، فيجب أن يعتمده شخص آخر.",
  "Needs a refresh by the person who raised it.": "يحتاج إلى تحديث ممن رفعه.",
  "workstream does not exist": "مسار العمل غير موجود",
  "parent does not exist": "النشاط الأب غير موجود",
  "parent is in a different workstream": "النشاط الأب في مسار عمل آخر",
  "parent chain loops": "سلسلة الأنشطة الأب تدور على نفسها",
  "durations must satisfy optimistic <= most likely <= pessimistic":
    "يجب أن تحقق المدد: المتفائلة <= الأرجح <= المتشائمة",
  "a milestone must have zero duration": "يجب أن تكون مدة المعلم صفراً",
  "an approval gate must be a milestone": "يجب أن تكون بوابة الاعتماد معلماً",
  "a task needs a duration above zero (or mark it as a milestone)":
    "المهمة تحتاج إلى مدة أكبر من صفر (أو اجعلها معلماً)",
  "summary activity has its own dependencies; its dates come from its children":
    "للنشاط التجميعي اعتماديات خاصة به؛ وتواريخه تأتي من أنشطته الفرعية",
  "depends on itself": "يعتمد على نفسه",
  "predecessor does not exist": "النشاط السابق غير موجود",
  "duplicate dependency": "اعتمادية مكررة",
  "no suggested owner role": "لا يوجد دور مالك مقترح",
  "The plan needs {needed} working days but the window has {window}: it would finish on {finish}, {late} after {requested}.":
    "تحتاج الخطة إلى {needed} من أيام العمل، والمتاح {window}: ستنتهي في {finish}، أي بعد {requested} بمقدار {late}.",
  "{count} with negative float: they cannot be finished in time for the event.":
    "{count} بفائض سالب: لا يمكن إنجازها في الوقت المناسب للفعالية.",
  "{count} with negative float: they cannot be finished by the requested finish date.":
    "{count} بفائض سالب: لا يمكن إنجازها قبل تاريخ النهاية المطلوب.",
  '"{name}" slipped {days}, from {before} to {after}.':
    'تأخر "{name}" بمقدار {days}، من {before} إلى {after}.',
  "The requested start is not a working day, so work begins on {day}.":
    "البداية المطلوبة ليست يوم عمل، لذلك يبدأ العمل في {day}.",
  '"{name}" cannot start on {asked}: it follows "{pred}" ({link}), so the earliest start is {earliest}. Change or remove that link to start earlier.':
    'لا يمكن أن يبدأ "{name}" في {asked}: فهو يتبع "{pred}" ({link})، وأبكر بداية له هي {earliest}. غيّر ذلك الرابط أو احذفه ليبدأ أبكر.',
  '"{name}" cannot start on {asked}: the earliest start is {earliest}.':
    'لا يمكن أن يبدأ "{name}" في {asked}: أبكر بداية له هي {earliest}.',
  'Start "{name}" when "{pred}" is half done ({half} of {all} days)':
    'بدء "{name}" عندما يبلغ "{pred}" منتصفه ({half} من {all} من الأيام)',
  'Defer "{name}" ({days})': 'تأجيل "{name}" ({days})',
  'Shorten "{name}" from {from} to {to} days': 'تقصير "{name}" من {from} إلى {to} من الأيام',
  "Start on {day} ({n} calendar days before the earliest start)":
    "البدء في {day} (قبل أبكر بداية بـ {n} من الأيام التقويمية)",
  "Reduce the buffer from {from}% to {to}% ({a} to {b} working days)":
    "تقليص الاحتياطي من {from}% إلى {to}% (من {a} إلى {b} من أيام العمل)",
  "Move the finish date to {day}": "نقل تاريخ النهاية إلى {day}",
  "Remove the {pct}% buffer ({days})": "إزالة الاحتياطي البالغ {pct}% ({days})",
  "Move the event to {start} - {finish} ({n} calendar days later)":
    "نقل الفعالية إلى {start} - {finish} (بعد {n} من الأيام التقويمية)",
  "Keep the plan as it is and move the event to the earliest date that fits: {start} - {finish}, {n} calendar days later.":
    "أبقِ الخطة كما هي وانقل الفعالية إلى أبكر تاريخ مناسب: {start} - {finish}، أي بعد {n} من الأيام التقويمية.",
  "Float: {n} working days": "الفائض: {n} من أيام العمل",
  "Includes {n} buffer days before it": "يشمل {n} من أيام الاحتياطي قبله",
  "Required PMBOK item is missing ({key})": "بند PMBOK إلزامي ناقص ({key})",
  "Assigned to {name}": "مُسنَد إلى {name}",
  "Starts no earlier than {date}": "لا يبدأ قبل {date}",
  "Baseline finish {date}": "نهاية خط الأساس {date}",

  // ---- what a server action answers with, "saved" messages, generation progress (src/lib/screen-sentences.ts)
  "Something went wrong. Please try again.": "حدث خطأ ما. حاول مرة أخرى.",
  "Something went wrong": "حدث خطأ ما",
  "You do not have permission to do that.": "ليست لديك صلاحية القيام بذلك.",
  "You do not have permission to change this project.": "ليست لديك صلاحية تعديل هذا المشروع.",
  "The plan has problems that must be fixed first.": "في الخطة مشكلات يجب إصلاحها أولاً.",
  "Invalid input": "إدخال غير صالح",
  "Invalid settings": "إعدادات غير صالحة",
  "Not allowed": "غير مسموح",
  "Choose an image first": "اختر صورة أولاً",
  "Choose a template file.": "اختر ملف قالب.",
  "Generation failed. Please try again.": "تعذّر التوليد. حاول مرة أخرى.",
  "Saved.": "تم الحفظ.",
  "Connection failed.": "تعذّر الاتصال.",
  "Unknown provider": "مزوّد غير معروف",
  "Unknown capability": "قدرة غير معروفة",

  Failed: "تعذّر التنفيذ",
  "Provider order saved.": "تم حفظ ترتيب المزوّدين.",
  "Routing saved.": "تم حفظ التوجيه.",
  "Pricing saved.": "تم حفظ الأسعار.",
  "Save the provider settings first.": "احفظ إعدادات المزوّد أولاً.",
  "Template renamed.": "تمت إعادة تسمية القالب.",
  "Copied to your templates.": "تم النسخ إلى قوالبك.",
  "Template archived.": "تمت أرشفة القالب.",
  "Template restored.": "تمت استعادة القالب.",
  "Shared with your organization.": "تمت المشاركة مع مؤسستك.",
  "Made private again.": "أصبح خاصاً من جديد.",
  "Template imported to your templates.": "تم استيراد القالب إلى قوالبك.",
  "Template updated. The earlier content is kept in its version history.":
    "تم تحديث القالب. المحتوى السابق محفوظ في سجل نُسخه.",
  "Version restored as the current content.": "تمت استعادة النسخة لتكون المحتوى الحالي.",
  "Check its descriptions: names of people the project does not know (for example a supplier's contact typed into a description or an activity) may have been copied into the template.":
    "راجع أوصافه: أسماء أشخاص لا يعرفهم المشروع (مثل جهة اتصال لدى مورّد كُتبت في وصف أو في نشاط) قد تكون نُسخت إلى القالب.",
  // ---- repair notes of a generation, a clean-up or a change request (screen-sentences.ts: REPAIR_*)
  "Left out the Project Manager: the plan is theirs, not an audience.":
    "استُبعد مدير المشروع: الخطة خطته، وليس من جمهورها.",
  "Added the weekly project team meeting.": "أُضيف الاجتماع الأسبوعي لفريق المشروع.",
  "A name with an e-mail address was ignored.": "تم تجاهل اسم يحتوي على عنوان بريد إلكتروني.",
  "No changes were needed.": "لم تكن هناك حاجة إلى أي تغيير.",
  'Dropped a dependency of "{name}" on an unknown activity ({key}).':
    'حُذف اعتماد "{name}" على نشاط غير معروف ({key}).',
  'Dropped a self-dependency on "{name}".': 'حُذف اعتماد "{name}" على نفسه.',
  'Ignored a duplicate activity key "{key}" ("{name}").':
    'تم تجاهل مفتاح نشاط مكرر "{key}" ("{name}").',
  '"{name}" named an unknown parent ({key}); moved to the top level.':
    '"{name}" أشار إلى نشاط أب غير معروف ({key})؛ نُقل إلى المستوى الأعلى.',
  '"{name}" had a parent in another workstream; moved to the top level.':
    '"{name}" كان له نشاط أب في مسار عمل آخر؛ نُقل إلى المستوى الأعلى.',
  'Broke a nesting loop at "{name}".': 'كُسرت حلقة تداخل عند "{name}".',
  'Removed a circular dependency: "{pred}" -> "{succ}".':
    'أُزيل اعتماد دائري: "{pred}" -> "{succ}".',
  'Removed a circular dependency involving "{name}".': 'أُزيل اعتماد دائري يشمل "{name}".',
  '"{name}" no longer lists "{pred}": it already waits for it through another activity.':
    '"{name}" لم يعد يذكر "{pred}": فهو ينتظره أصلاً عبر نشاط آخر.',
  '"{copy}" was a second copy of "{keep}" and was merged into it.':
    '"{copy}" كان نسخة ثانية من "{keep}" ودُمج فيه.',
  "Ignored {n} row for activities that do not exist.":
    "تم تجاهل صفوف لأنشطة غير موجودة، وعددها {n}.",
  "Ignored {n} rows for activities that do not exist.":
    "تم تجاهل صفوف لأنشطة غير موجودة، وعددها {n}.",
  "Ignored {n} reference to stakeholders that do not exist.":
    "تم تجاهل إشارات إلى أصحاب مصلحة غير موجودين، وعددها {n}.",
  "Ignored {n} references to stakeholders that do not exist.":
    "تم تجاهل إشارات إلى أصحاب مصلحة غير موجودين، وعددها {n}.",
  "Ignored {n} repeated row for the same activity.": "تم تجاهل صفوف مكررة للنشاط نفسه، وعددها {n}.",
  "Ignored {n} repeated rows for the same activity.":
    "تم تجاهل صفوف مكررة للنشاط نفسه، وعددها {n}.",
  "{item}: the gate's approver is its Accountable person.":
    "{item}: معتمِد البوابة هو المُساءَل عنها.",
  "{item}: kept one Accountable person.": "{item}: أُبقي على مُساءَل واحد.",
  "{item}: added a Responsible person.": "{item}: أُضيف مسؤول عن التنفيذ.",
  "{item}: added an Accountable person.": "{item}: أُضيف مُساءَل.",
  "{item}: made one of the Responsible people Accountable.":
    "{item}: جُعل أحد المسؤولين عن التنفيذ مُساءَلاً.",
  "{item}: the Sponsor approves, the Project Manager prepares.":
    "{item}: راعي المشروع يعتمد، ومدير المشروع يُعِدّ.",
  "{item}: the Sponsor is not responsible for day-to-day work; the Project Manager is.":
    "{item}: راعي المشروع ليس مسؤولاً عن العمل اليومي؛ بل مدير المشروع.",
  "Ignored {n} risk for workstreams that do not exist.":
    "تم تجاهل مخاطر لمسارات عمل غير موجودة، وعددها {n}.",
  "Ignored {n} risks for workstreams that do not exist.":
    "تم تجاهل مخاطر لمسارات عمل غير موجودة، وعددها {n}.",
  "Left out {n} risk whose title was already in the register.":
    "استُبعدت مخاطر عنوانها موجود في السجل أصلاً، وعددها {n}.",
  "Left out {n} risks whose title was already in the register.":
    "استُبعدت مخاطر عنوانها موجود في السجل أصلاً، وعددها {n}.",
  "Kept the {max} highest-scoring risks in {n} workstream.":
    "أُبقي على أعلى {max} مخاطر درجةً في مسارات عمل عددها {n}.",
  "Kept the {max} highest-scoring risks in {n} workstreams.":
    "أُبقي على أعلى {max} مخاطر درجةً في مسارات عمل عددها {n}.",
  "Added {n} standard risk so every workstream has at least {min}.":
    "أُضيفت مخاطر قياسية عددها {n} ليكون لكل مسار عمل {min} على الأقل.",
  "Added {n} standard risks so every workstream has at least {min}.":
    "أُضيفت مخاطر قياسية عددها {n} ليكون لكل مسار عمل {min} على الأقل.",
  "{n} item referred to a stakeholder that does not exist and was kept as a group.":
    "عناصر أشارت إلى صاحب مصلحة غير موجود فأُبقيت كمجموعة، وعددها {n}.",
  "{n} items referred to a stakeholder that does not exist and were kept as a group.":
    "عناصر أشارت إلى صاحب مصلحة غير موجود فأُبقيت كمجموعة، وعددها {n}.",
  "Added a standard item for {n} stakeholder the answer left out.":
    "أُضيف عنصر قياسي لأصحاب مصلحة أغفلتهم الإجابة، وعددهم {n}.",
  "Added a standard item for {n} stakeholders the answer left out.":
    "أُضيف عنصر قياسي لأصحاب مصلحة أغفلتهم الإجابة، وعددهم {n}.",
  'Dropped a duplicate suggestion for "{name}".': 'حُذف اقتراح مكرر لـ "{name}".',
  "{n} suggested quadrant was recalculated from power and interest using your organization's threshold.":
    "أُعيد حساب الأرباع المقترحة من النفوذ والاهتمام وفق حدّ مؤسستك، وعددها {n}.",
  "{n} suggested quadrants were recalculated from power and interest using your organization's threshold.":
    "أُعيد حساب الأرباع المقترحة من النفوذ والاهتمام وفق حدّ مؤسستك، وعددها {n}.",
  'Rename ignored: no activity "{key}".': 'تم تجاهل إعادة التسمية: لا يوجد نشاط "{key}".',
  '"{name}" is a standard or event item and keeps its name.':
    '"{name}" عنصر قياسي أو من عناصر الفعالية ويحتفظ باسمه.',
  'Duration ignored: no activity "{key}".': 'تم تجاهل المدة: لا يوجد نشاط "{key}".',
  '"{name}" has a fixed length and keeps it.': '"{name}" له مدة ثابتة ويحتفظ بها.',
  'Removal ignored: no activity "{key}".': 'تم تجاهل الحذف: لا يوجد نشاط "{key}".',
  '"{name}" has sub-activities and cannot be removed.': '"{name}" له أنشطة فرعية ولا يمكن حذفه.',
  '"{name}" is the last activity of its workstream and stays.':
    '"{name}" هو آخر نشاط في مسار عمله ويبقى.',
  '"{name}" cannot be removed.': '"{name}" لا يمكن حذفه.',
  'Addition "{name}" ignored: its key must be new.':
    'تم تجاهل إضافة "{name}": يجب أن يكون مفتاحه جديداً.',
  'Addition "{name}" ignored: no workstream "{key}".':
    'تم تجاهل إضافة "{name}": لا يوجد مسار عمل "{key}".',
  'Addition "{name}" ignored: it contains an e-mail address.':
    'تم تجاهل إضافة "{name}": تحتوي على عنوان بريد إلكتروني.',
  "{item}: approver set to {name} (the suggested approver).":
    "{item}: عُيّن {name} معتمِداً (المعتمِد المقترح).",
  "Changes: {list}.": "التغييرات: {list}.",
  "{n} renamed": "أُعيدت تسمية {n}",
  "{n} re-timed": "عُدّلت مدة {n}",
  "{n} removed": "حُذف {n}",
  "{n} added": "أُضيف {n}",
  "{item}: Responsible {responsible}, Accountable {accountable} (filled in from the default RACI).":
    "{item}: المسؤول عن التنفيذ {responsible}، والمُساءَل {accountable} (مُلئت من مصفوفة RACI الافتراضية).",
  nobody: "لا أحد",
  "{what} (change {n})": "{what} (التغيير {n})",
  // ---- what the application writes about an AI provider (screen-sentences.ts: AI_SENTENCES, PROVIDER_FAILURES)
  "Bedrock requires an AWS region": "يتطلب Bedrock منطقة AWS",
  "Azure OpenAI requires an endpoint": "يتطلب Azure OpenAI عنوان نقطة النهاية",
  "Ollama / OpenAI-compatible requires a base URL":
    "يتطلب Ollama / OpenAI-compatible عنوان URL أساسياً",
  "AI_DEFAULT_PROVIDER=none is a test-only switch (it turns the AI off) and is refused outside test mode. Remove it from the environment, or set a real provider (for example AI_DEFAULT_PROVIDER=ANTHROPIC with its key and model).":
    "AI_DEFAULT_PROVIDER=none مفتاح للاختبار فقط (يوقف الذكاء الاصطناعي) ويُرفض خارج وضع الاختبار. احذفه من متغيرات البيئة، أو عيّن مزوّداً حقيقياً (مثلاً AI_DEFAULT_PROVIDER=ANTHROPIC مع مفتاحه ونموذجه).",
  System: "النظام",
  "Unknown user": "مستخدم غير معروف",
  "The provider refused the API key or credentials. Check them and save again. The provider said: {details}":
    "رفض المزوّد مفتاح API أو بيانات الاعتماد. تحقّق منها واحفظ من جديد. قال المزوّد: {details}",
  "The provider is limiting requests right now. Wait a minute and try again. The provider said: {details}":
    "المزوّد يحدّ من عدد الطلبات الآن. انتظر دقيقة وأعد المحاولة. قال المزوّد: {details}",
  "The provider did not answer in time. Check the address, or allow a longer timeout. The provider said: {details}":
    "لم يُجب المزوّد في الوقت المحدد. تحقّق من العنوان، أو اسمح بمهلة أطول. قال المزوّد: {details}",
  "The provider refused the request. Check the model name and the other settings. The provider said: {details}":
    "رفض المزوّد الطلب. تحقّق من اسم النموذج ومن الإعدادات الأخرى. قال المزوّد: {details}",
  "The provider's own service failed. Try again later. The provider said: {details}":
    "تعطّلت خدمة المزوّد نفسها. أعد المحاولة لاحقاً. قال المزوّد: {details}",
  "Could not connect to the provider. Check the base URL or endpoint, and that the service is running. The provider said: {details}":
    "تعذّر الاتصال بالمزوّد. تحقّق من عنوان URL الأساسي أو نقطة النهاية، ومن أن الخدمة تعمل. قال المزوّد: {details}",
  "The connection test failed. The provider said: {details}":
    "أخفق اختبار الاتصال. قال المزوّد: {details}",
  // ---- the validation library's default messages, said again (validation-text.ts)
  "This field is required": "هذا الحقل مطلوب",
  "Not a valid value: {expected} was expected, {received} was given":
    "قيمة غير صالحة: المتوقع {expected}، والمُدخل {received}",
  "Not a valid value: {value} was expected": "قيمة غير صالحة: المتوقع {value}",
  "Not a valid choice: one of {values} was expected": "اختيار غير صالح: المتوقع أحد {values}",
  "{what} must not be more than {n}": "{what} يجب ألا يزيد على {n}",
  "{what} must be less than {n}": "{what} يجب أن يكون أقل من {n}",
  "{what} must not be less than {n}": "{what} يجب ألا يقل عن {n}",
  "{what} must be more than {n}": "{what} يجب أن يكون أكثر من {n}",
  "{what} must be exactly {n}": "{what} يجب أن يكون {n} بالضبط",
  "Not a valid text: it must start with {text}": "نص غير صالح: يجب أن يبدأ بـ {text}",
  "Not a valid text: it must end with {text}": "نص غير صالح: يجب أن ينتهي بـ {text}",
  "Not a valid text: it must contain {text}": "نص غير صالح: يجب أن يحتوي على {text}",
  "Not a valid text: it does not have the form that is asked for ({pattern})":
    "نص غير صالح: ليس بالصيغة المطلوبة ({pattern})",
  "Not valid: {format} was expected": "غير صالح: المتوقع {format}",
  "Not a valid number: it must be a multiple of {n}": "رقم غير صالح: يجب أن يكون من مضاعفات {n}",
  "Not a known field: {keys}": "حقل غير معروف: {keys}",
  "Not known fields: {keys}": "حقول غير معروفة: {keys}",
  "A name in {where} is not valid": "اسم غير صالح في {where}",
  "A value in {where} is not valid": "قيمة غير صالحة في {where}",
  "Not a valid kind: {options} was expected": "نوع غير صالح: المتوقع {options}",
  "Not a valid value: it fits more than one of the choices":
    "قيمة غير صالحة: تطابق أكثر من خيار واحد",
  "Not a valid value": "قيمة غير صالحة",
  "The number of characters": "عدد الأحرف",
  "The number of items": "عدد العناصر",
  "The number of entries": "عدد المدخلات",
  "The size in bytes": "الحجم بالبايت",
  "The value": "المقدار",
  "a text": "نص",
  "a number": "رقم",
  "a whole number": "عدد صحيح",
  "yes or no": "نعم أو لا",
  "a list": "قائمة",
  "a group of fields": "مجموعة حقول",
  "a date": "تاريخ",
  nothing: "لا شيء",
  "an empty value": "قيمة فارغة",
  "not a number": "ليس رقماً",
  "a file": "ملف",
  "an e-mail address": "عنوان بريد إلكتروني",
  "a web address": "عنوان ويب",
  "a date and time": "تاريخ ووقت",
  "a time": "وقت",
  "a length of time": "مدة زمنية",
  "text in the JSON format": "نص بصيغة JSON",
  "Reviewing your intake...": "جارٍ مراجعة بياناتك...",
  "Adding activities...": "جارٍ إضافة الأنشطة...",
  "Regenerating this workstream...": "جارٍ إعادة توليد مسار العمل هذا...",
  "Refining the response...": "جارٍ تحسين الإجابة...",
  "Trying the next provider...": "جارٍ تجربة المزوّد التالي...",
  "Generating workstreams and activities...": "جارٍ توليد مسارات العمل والأنشطة...",
  "Saving the plan...": "جارٍ حفظ الخطة...",
  "Identifying stakeholders...": "جارٍ تحديد أصحاب المصلحة...",
  "Saving the register...": "جارٍ حفظ السجل...",
  "Assigning responsibilities...": "جارٍ توزيع المسؤوليات...",
  "Saving the matrix...": "جارٍ حفظ المصفوفة...",
  "Identifying risks...": "جارٍ تحديد المخاطر...",
  "Planning communications...": "جارٍ تخطيط التواصل...",
  "Adapting the template to your project...": "جارٍ تكييف القالب مع مشروعك...",
  "Configure an AI provider (Admin > AI Providers) to get AI-generated plans. Showing the built-in template instead.":
    "اضبط مزوّد ذكاء اصطناعي (الإدارة > مزوّدو الذكاء الاصطناعي) للحصول على خطط يولّدها الذكاء الاصطناعي. يُعرض القالب المدمج بدلاً من ذلك.",
  "The AI provider could not produce a valid result. Showing the built-in template instead; you can retry or edit it.":
    "لم يتمكن مزوّد الذكاء الاصطناعي من إنتاج نتيجة صالحة. يُعرض القالب المدمج بدلاً من ذلك؛ يمكنك إعادة المحاولة أو تعديله.",
  "Write a reason.": "اكتب سبباً.",
  "Logo must be a PNG, JPEG or WebP image.": "يجب أن يكون الشعار صورة PNG أو JPEG أو WebP.",
  "File content does not match its image type.": "محتوى الملف لا يطابق نوع الصورة.",
  "Date must be YYYY-MM-DD": "يجب أن يكون التاريخ بالصيغة YYYY-MM-DD",
  "Use a real date (YYYY-MM-DD)": "استخدم تاريخاً حقيقياً (YYYY-MM-DD)",
  "Give the request a title": "اكتب عنواناً للطلب",
  "The buffer cannot be negative": "لا يمكن أن يكون الاحتياطي سالباً",
  "The buffer is limited to 50%": "الحد الأقصى للاحتياطي 50%",
  "Name the blackout": "اكتب اسماً لليوم المحظور",
  "Give the role a name": "اكتب اسماً للدور",
  "Give the template a name": "اكتب اسماً للقالب",
  "A template name cannot contain an e-mail address":
    "لا يجوز أن يحتوي اسم القالب على عنوان بريد إلكتروني",
  "A description cannot contain an e-mail address":
    "لا يجوز أن يحتوي الوصف على عنوان بريد إلكتروني",
  "A note cannot contain an e-mail address": "لا يجوز أن تحتوي الملاحظة على عنوان بريد إلكتروني",
  "A template cannot contain an e-mail address": "لا يجوز أن يحتوي القالب على عنوان بريد إلكتروني",
  "The note is too long (300 characters at most)": "الملاحظة أطول من اللازم (300 حرف على الأكثر)",
  "Give the project a name": "اكتب اسماً للمشروع",
  "Describe what you want to achieve (at least a sentence)":
    "صف ما تريد تحقيقه (جملة واحدة على الأقل)",
  "Give the stakeholder a name": "اكتب اسماً لصاحب المصلحة",
  "Not a valid email address": "عنوان البريد الإلكتروني غير صالح",
  "An added activity needs a key that starts with new-":
    "يحتاج النشاط المضاف إلى مفتاح يبدأ بـ new-",
  "Name the new activity": "اكتب اسماً للنشاط الجديد",
  "Change at least one field": "غيّر حقلاً واحداً على الأقل",
  "Add at least one change": "أضف تغييراً واحداً على الأقل",
  "A key is 1-40 letters, digits, - or _": "المفتاح من 1 إلى 40 حرفاً أو رقماً أو - أو _",
  "Give the risk a title": "اكتب عنواناً للخطر",
  "Describe the risk": "صف الخطر",
  "Say who this is for": "اذكر لمن هذا",
  "Say what they need to know": "اذكر ما يحتاجون إلى معرفته",
  "Give a format": "اذكر الصيغة",
  "Give a channel": "اذكر القناة",
  "Say who owns it": "اذكر من المسؤول عنه",
  "A recurring meeting must be daily, weekly, bi-weekly or monthly":
    "الاجتماع المتكرر يكون يومياً أو أسبوعياً أو كل أسبوعين أو شهرياً",
  "A calendar needs at least one working day in the week":
    "يحتاج التقويم إلى يوم عمل واحد على الأقل في الأسبوع",
  "An organization needs at least one calendar": "تحتاج المؤسسة إلى تقويم واحد على الأقل",
  "Keep at least one working day": "أبقِ يوم عمل واحداً على الأقل",
  "Not a real calendar date": "ليس تاريخاً حقيقياً في التقويم",
  "That date is already marked on this calendar": "ذلك التاريخ مسجّل في هذا التقويم بالفعل",
  "That date is already a blackout for this project": "ذلك التاريخ يوم محظور في هذا المشروع بالفعل",
  "The organization has no calendar yet": "ليس للمؤسسة تقويم بعد",
  "Select at least one change to apply.": "اختر تغييراً واحداً على الأقل لتطبيقه.",
  "One of the selected changes is no longer available.": "أحد التغييرات المختارة لم يعد متاحاً.",
  "That option is no longer available. Review the plan again.":
    "ذلك الخيار لم يعد متاحاً. راجع الخطة من جديد.",
  "The event cannot be moved far enough to fit.": "لا يمكن تأخير الفعالية بما يكفي.",
  "The new finish date is not valid.": "تاريخ النهاية الجديد غير صالح.",
  "The new start date is not valid.": "تاريخ البداية الجديد غير صالح.",
  "Buffer must be a whole number of working days, 0 or more":
    "يجب أن يكون الاحتياطي عدداً صحيحاً من أيام العمل، 0 أو أكثر",
  "The activity hierarchy contains a loop": "تسلسل الأنشطة يحتوي على حلقة",
  "Activity name cannot be empty": "لا يمكن أن يكون اسم النشاط فارغاً",
  "Workstream name cannot be empty": "لا يمكن أن يكون اسم مسار العمل فارغاً",
  "Activity not found": "النشاط غير موجود",
  "Workstream not found": "مسار العمل غير موجود",
  "Parent activity not found": "النشاط الأب غير موجود",
  "Target parent not found": "النشاط الأب المقصود غير موجود",
  "Sibling not found": "النشاط المجاور غير موجود",
  "Already at the top level": "هو في المستوى الأعلى بالفعل",
  "There is no previous activity to nest under": "لا يوجد نشاط قبله لإدراجه تحته",
  "An activity cannot be moved inside itself": "لا يمكن نقل نشاط إلى داخل نفسه",
  "An activity cannot depend on itself": "لا يمكن أن يعتمد النشاط على نفسه",
  "Lag must be a whole number of working days": "يجب أن يكون التأخير عدداً صحيحاً من أيام العمل",
  "A person can have only one role on an activity.": "لا يكون للشخص إلا دور واحد في النشاط.",
  "Add at least one stakeholder besides the Project Manager first (the stakeholders step).":
    "أضف أولاً صاحب مصلحة واحداً على الأقل غير مدير المشروع (خطوة أصحاب المصلحة).",
  "Add stakeholders first (the stakeholders step): the plan is built from them.":
    "أضف أصحاب المصلحة أولاً (خطوة أصحاب المصلحة): الخطة تُبنى منهم.",
  "The plan has no workstreams yet. Generate the work breakdown first.":
    "لا توجد مسارات عمل في الخطة بعد. ولّد هيكل العمل أولاً.",
  "Two items share an id.": "عنصران يشتركان في معرّف واحد.",
  "Two risks share an id.": "خطران يشتركان في معرّف واحد.",
  "Activity or stakeholder not found": "النشاط أو صاحب المصلحة غير موجود",
  "Item not found": "العنصر غير موجود",
  "Risk not found": "الخطر غير موجود",
  "Stakeholder not found": "صاحب المصلحة غير موجود",
  "Library entry not found": "عنصر المكتبة غير موجود",
  "An organization needs at least one Org Admin": "تحتاج المؤسسة إلى مسؤول مؤسسة واحد على الأقل",
  "An account with this email already exists": "يوجد حساب بهذا البريد الإلكتروني بالفعل",
  "User added.": "أُضيف المستخدم.",
  "Role changed.": "تغيّر الدور.",
  "Enter the person's name.": "أدخل اسم الشخص.",
  "Enter a valid email address.": "أدخل بريداً إلكترونياً صحيحاً.",
  "The password needs at least 8 characters.": "يجب ألا تقل كلمة المرور عن 8 أحرف.",
  "Choose a role.": "اختر دوراً.",
  "The built-in plan for this project type: workstreams, PMBOK standard items and gates.":
    "الخطة المدمجة لهذا النوع من المشاريع: مسارات العمل وبنود PMBOK القياسية والبوابات.",
  "User not found": "المستخدم غير موجود",

  "User not found in this organization": "المستخدم غير موجود في هذه المؤسسة",
  "Member not found": "العضو غير موجود",
  "Person not found": "الشخص غير موجود",
  "Choose Editor, Contributor or Viewer": "اختر محرِّراً أو مساهماً أو مشاهداً",
  "That person is already on the team": "ذلك الشخص عضو في الفريق بالفعل",
  "Nothing was deleted: confirm the deletion first.": "لم يُحذف شيء: أكّد الحذف أولاً.",
  "Only someone who can report progress on this project can be given work.":
    "لا تُسنَد الأعمال إلا لمن يستطيع الإبلاغ عن التقدم في هذا المشروع.",
  "The project owner cannot be changed here": "لا يمكن تغيير مالك المشروع من هنا",
  "The project owner is already on the team": "مالك المشروع عضو في الفريق بالفعل",
  "Baseline not found": "خط الأساس غير موجود",
  "Blackout not found": "اليوم المحظور غير موجود",
  "Calendar not found": "التقويم غير موجود",
  "Gate not found": "البوابة غير موجودة",
  "Holiday not found": "العطلة غير موجودة",
  "Project not found": "المشروع غير موجود",
  "Set the first baseline before re-baselining.": "اعتمد خط الأساس الأول قبل اعتماد خط أساس جديد.",
  "This project already has a baseline. Use re-baseline to change it.":
    "لهذا المشروع خط أساس بالفعل. استخدم «اعتماد خط أساس جديد» لتغييره.",
  "This project is baselined; the wizard can no longer change it.":
    "لهذا المشروع خط أساس معتمد؛ لم يعد المعالج قادراً على تغييره.",
  "This project is closed.": "هذا المشروع مغلق.",
  "Progress can be reported once the plan has a baseline.":
    "يمكن تسجيل التقدم بعد أن يكون للخطة خط أساس.",
  "Re-planning starts once the plan has a baseline.":
    "تبدأ إعادة الجدولة بعد أن يكون للخطة خط أساس.",
  "Report progress on the individual activities inside this group.":
    "سجّل التقدم على الأنشطة المفردة داخل هذه المجموعة.",
  "Assign the individual activities inside this group.": "أسنِد الأنشطة المفردة داخل هذه المجموعة.",
  "You can only update activities assigned to you.": "لا يمكنك تحديث إلا الأنشطة المسندة إليك.",
  "Nothing has changed.": "لم يتغير شيء.",
  "Nothing would change.": "لن يتغير شيء.",
  "There is nothing to re-plan yet.": "لا يوجد ما يُعاد جدولته بعد.",
  "The plan changed since you looked at it. Review the change again.":
    "تغيّرت الخطة منذ أن اطّلعت عليها. راجع التغيير من جديد.",
  "The plan changed since you looked at it. Review the changes again.":
    "تغيّرت الخطة منذ أن اطّلعت عليها. راجع التغييرات من جديد.",
  "A group cannot be moved as a whole; move the activities inside it.":
    "لا يمكن نقل المجموعة كاملة؛ انقل الأنشطة التي بداخلها.",
  "A milestone or gate has no length. Move it instead.":
    "المعلم أو البوابة لا مدة لهما. انقله بدلاً من ذلك.",
  "That activity is not part of this plan.": "ذلك النشاط ليس جزءاً من هذه الخطة.",
  "This work has already started: its start is fixed by what really happened.":
    "هذا العمل بدأ بالفعل: بدايته محددة بما حدث فعلاً.",
  "This work is done; its length can no longer change.":
    "هذا العمل منجز؛ لم يعد ممكناً تغيير مدته.",
  "Change control starts once the project has a baseline.":
    "يبدأ ضبط التغييرات بعد أن يكون للمشروع خط أساس.",
  "Change request not found": "طلب التغيير غير موجود",
  "Another baseline was just saved. Reload and review it first.":
    "حُفظ خط أساس آخر للتو. أعد التحميل وراجعه أولاً.",
  "Only the person who raised a request can refresh it.": "لا يحدّث الطلب إلا من رفعه.",
  "Only the person who raised a request can withdraw it.": "لا يسحب الطلب إلا من رفعه.",
  "The project sponsor can already open this project.":
    "راعي المشروع يستطيع فتح هذا المشروع بالفعل.",
  "The request changed since you opened it. Review it again.":
    "تغيّر الطلب منذ أن فتحته. راجعه من جديد.",
  "This request has already been decided.": "سبق البتّ في هذا الطلب.",
  "This request needs a refresh before it can be approved: ask the person who raised it to refresh it.":
    "يحتاج هذا الطلب إلى تحديث قبل الموافقة عليه: اطلب ممن رفعه أن يحدّثه.",
  "This request was decided or changed while you were approving it. Reload it.":
    "بُتّ في هذا الطلب أو تغيّر أثناء موافقتك عليه. أعد تحميله.",
  "The plan moved since this request was raised (another change, progress, or a new day). Ask the person who raised it to refresh it.":
    "تحرّكت الخطة منذ رفع هذا الطلب (تغيير آخر، أو تقدّم، أو يوم جديد). اطلب ممن رفعه أن يحدّثه.",
  "The plan has no execution activities yet. Open the timeline step once, then raise the request again.":
    "ليس في الخطة أنشطة تنفيذ بعد. افتح خطوة الجدول الزمني مرة واحدة، ثم ارفع الطلب من جديد.",
  "This project has no event dates to move.": "ليس لهذا المشروع تواريخ فعالية لنقلها.",
  "The event cannot finish before it starts.": "لا يمكن أن تنتهي الفعالية قبل أن تبدأ.",
  "The event cannot start before the earliest day work can start.":
    "لا يمكن أن تبدأ الفعالية قبل أبكر يوم يمكن أن يبدأ فيه العمل.",
  "Move the event once per request.": "انقل الفعالية مرة واحدة في الطلب.",
  "A stakeholder is linked to a user that does not exist.":
    "أحد أصحاب المصلحة مرتبط بمستخدم غير موجود.",
  "Two added activities or stakeholders share a key.":
    "نشاطان مضافان أو صاحبا مصلحة مضافان يشتركان في مفتاح واحد.",
  "Invalid change": "تغيير غير صالح",
  "invalid stakeholder": "صاحب مصلحة غير صالح",
  "only activities that are already in the plan can be removed.":
    "لا يُحذف إلا الأنشطة الموجودة في الخطة بالفعل.",
  "only stakeholders that are already in the register can be removed.":
    "لا يُحذف إلا أصحاب المصلحة الموجودون في السجل بالفعل.",
  "that activity does not exist (any more).": "ذلك النشاط غير موجود (لم يعد موجوداً).",
  "that approver is not a stakeholder of this project.":
    "ذلك المعتمِد ليس من أصحاب المصلحة في هذا المشروع.",
  "that stakeholder does not exist (add it earlier in this request).":
    "صاحب المصلحة ذلك غير موجود (أضفه قبل ذلك في هذا الطلب).",
  "that stakeholder does not exist (any more).": "صاحب المصلحة ذلك غير موجود (لم يعد موجوداً).",
  "that workstream does not exist.": "مسار العمل ذلك غير موجود.",
  "there is no such link to remove.": "لا يوجد رابط كهذا لحذفه.",
  "Restore the template before changing its content.": "استعد القالب قبل تغيير محتواه.",
  "Restore the template before publishing it.": "استعد القالب قبل مشاركته.",
  "Someone else changed this template a moment ago. Reload and try again.":
    "غيّر شخص آخر هذا القالب قبل لحظات. أعد التحميل وحاول مرة أخرى.",
  "That is already the current version.": "تلك هي النسخة الحالية بالفعل.",
  "That version does not exist.": "تلك النسخة غير موجودة.",
  "This is not a PMO Planner template file.": "هذا ليس ملف قالب من PMO Planner.",
  "This is not a template file (it is not valid JSON).": "هذا ليس ملف قالب (ليس JSON صالحاً).",
  "This template is archived.": "هذا القالب مؤرشف.",
  "This template is too large to save.": "هذا القالب أكبر من أن يُحفظ.",
  "You cannot change this template": "لا يمكنك تغيير هذا القالب",
  // with names or figures (ACTION_SHAPES)
  "Contacting {provider}...": "جارٍ الاتصال بـ {provider}...",
  "{provider} is busy, retrying in {seconds}s ({retry})...":
    "{provider} مشغول، إعادة المحاولة بعد {seconds} ث ({retry})...",
  "AI rate limit reached for this user. Try again in {seconds}s.":
    "بلغتَ حد استخدام الذكاء الاصطناعي لهذا المستخدم. حاول مجدداً بعد {seconds} ث.",
  "AI rate limit reached for this org. Try again in {seconds}s.":
    "بلغت المؤسسة حد استخدام الذكاء الاصطناعي. حاول مجدداً بعد {seconds} ث.",
  "Configure {provider} before using it in the chain":
    "اضبط {provider} قبل استخدامه في سلسلة البدائل",
  "Connected ({ms} ms).": "تم الاتصال ({ms} مللي ثانية).",
  "Write a reason of at least {n} characters.": "اكتب سبباً لا يقل طوله عن {n} من الأحرف.",
  "Keep the reason under {n} characters.": "اجعل السبب أقل من {n} من الأحرف.",
  "Logo must be {n} KB or smaller.": "يجب ألا يزيد حجم الشعار على {n} كيلوبايت.",
  '"{name}" is already in the library': '"{name}" موجود في المكتبة بالفعل',
  "The library is limited to {n} roles": "الحد الأقصى للمكتبة {n} من الأدوار",
  "Used by {n} project(s); move them to another calendar first":
    "مستخدم في {n} من المشاريع؛ انقلها إلى تقويم آخر أولاً",
  "At most {n} blackout dates per project": "{n} من الأيام المحظورة على الأكثر لكل مشروع",
  '"{day}" is not a date in YYYY-MM-DD form': '"{day}" ليس تاريخاً بالصيغة YYYY-MM-DD',
  '"{day}" is not a real calendar date': '"{day}" ليس تاريخاً حقيقياً في التقويم',
  "No working day within {n} days of {day}: check the weekend days and holidays":
    "لا يوجد يوم عمل خلال {n} يوماً من {day}: راجع أيام العطلة الأسبوعية والعطل",
  "Missing {permission}": "صلاحية ناقصة: {permission}",
  '"{name}" is a required PMBOK artifact and cannot be deleted. You can rename or edit it.':
    '"{name}" مُخرَج إلزامي من PMBOK ولا يمكن حذفه. يمكنك إعادة تسميته أو تعديله.',
  '"{name}" is a required PMBOK artifact. Move it to another workstream before deleting this one.':
    '"{name}" مُخرَج إلزامي من PMBOK. انقله إلى مسار عمل آخر قبل حذف هذا المسار.',
  '"{name}" is a required PMBOK item and cannot be deleted.':
    '"{name}" بند PMBOK إلزامي ولا يمكن حذفه.',
  "Circular dependency: {pred} already depends (directly or indirectly) on {succ}":
    "اعتماد دائري: {pred} يعتمد بالفعل (مباشرة أو بصورة غير مباشرة) على {succ}",
  "Circular dependency: {cycle}": "اعتماد دائري: {cycle}",
  "These activities cannot be ordered because of a circular or self-referencing link through a group: {names}":
    "لا يمكن ترتيب هذه الأنشطة بسبب رابط دائري أو رابط يعود إلى نفسه عبر مجموعة: {names}",
  '"{name}" depends on an activity that does not exist': '"{name}" يعتمد على نشاط غير موجود',
  '"{name}" depends on itself': '"{name}" يعتمد على نفسه',
  '"{name}" has a lag that is not a whole number': '"{name}" له تأخير ليس عدداً صحيحاً',
  '"{name}" has a parent that does not exist': '"{name}" له نشاط أب غير موجود',
  '"{name}" is its own parent': '"{name}" هو النشاط الأب لنفسه',
  "A project can have at most {n} stakeholders.": "لا يزيد عدد أصحاب المصلحة في المشروع على {n}.",
  "The event can run at most {n} days.": "لا تزيد مدة الفعالية على {n} يوماً.",
  "{label} has progress recorded and cannot be removed: keep the event at least that long.":
    "{label} سُجّل عليه تقدّم ولا يمكن حذفه: أبقِ الفعالية بهذه المدة على الأقل.",
  "{label} has progress recorded and cannot be removed.": "{label} سُجّل عليه تقدّم ولا يمكن حذفه.",
  "{label} has progress recorded, so activities cannot be added under it.":
    "{label} سُجّل عليه تقدّم، فلا يمكن إضافة أنشطة تحته.",
  "{label} is a milestone or gate and cannot contain activities.":
    "{label} معلم أو بوابة ولا يمكن أن يحتوي على أنشطة.",
  "{label} is a group. The RACI is kept on the activities and gates inside it.":
    "{label} مجموعة. تُحفظ مصفوفة RACI على الأنشطة والبوابات التي بداخلها.",
  "{label} is not an approval gate.": "{label} ليس بوابة اعتماد.",
  "{id} is not an activity added earlier in this request.":
    "{id} ليس نشاطاً أُضيف قبل ذلك في هذا الطلب.",
  "The template file is too large (at most {n} KB).":
    "ملف القالب أكبر من اللازم ({n} كيلوبايت على الأكثر).",
  "Unsupported template version {found}; this app reads version {supported}.":
    "نسخة القالب {found} غير مدعومة؛ هذا التطبيق يقرأ النسخة {supported}.",
  "Invalid template: {details}": "قالب غير صالح: {details}",
  // a sentence before or after another one (LEAD_INS, FOLLOW_UPS), and the ones that wrap a count or a sentence
  "A change request needs a reason.": "طلب التغيير يحتاج إلى سبب.",
  "A re-baseline needs a reason.": "اعتماد خط أساس جديد يحتاج إلى سبب.",
  "Say why the request is rejected.": "اذكر سبب رفض الطلب.",
  "The plan misses the requested finish date.": "الخطة تتجاوز النهاية المطلوبة.",
  "You raised this request. Write why you are approving it yourself.":
    "أنت من رفع هذا الطلب. اكتب لماذا توافق عليه بنفسك.",
  "Saved as a template. Find it under Templates.": "حُفظ كقالب. تجده ضمن القوالب.",
  "The plan changed since this request was raised: refresh it, or withdraw it and raise a new one.":
    "تغيّرت الخطة منذ رفع هذا الطلب: حدّثه، أو اسحبه وارفع طلباً جديداً.",
  "The request can no longer be applied as written: withdraw it and raise a new one.":
    "لم يعد ممكناً تطبيق الطلب كما كُتب: اسحبه وارفع طلباً جديداً.",
  "Change {n}: {what}": "التغيير {n}: {what}",
  "The plan would have errors: {issues}": "ستكون في الخطة أخطاء: {issues}",
  "The baseline cannot be set yet: {things} to fix.":
    "لا يمكن اعتماد خط الأساس بعد: يجب إصلاح {things}.",
  "The change cannot be approved yet: {things} to fix.":
    "لا يمكن الموافقة على التغيير بعد: يجب إصلاح {things}.",
};

/** The Gregorian months in Arabic (the Gantt snapshot of the PDF names them); the years stay in Western digits. */
export const MONTHS_AR = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
] as const;

/**
 * A count with its noun, for `countOf` (lang.ts), in the shapes Arabic grammar asks for: ONE and TWO are words (the noun
 * with "واحد", and the dual), three to ten take the plural, eleven and more the singular. So "1 working day" is
 * "يوم عمل واحد" and "2 working days" is "يوما عمل": the figure is in the words, not in digits (tests read them back as 1
 * and 2 when they compare the figures of the two languages: `arabicFigures` in tests/helpers/export-text.ts).
 * DRAFTED ARABIC: needs native review.
 */
export const UNITS_AR: Record<string, { one: string; two: string; few: string; many: string }> = {
  "working day": {
    one: "يوم عمل واحد",
    two: "يوما عمل",
    few: "{n} أيام عمل",
    many: "{n} يوم عمل",
  },
  activity: { one: "نشاط واحد", two: "نشاطان", few: "{n} أنشطة", many: "{n} نشاطاً" },
  workstream: {
    one: "مسار عمل واحد",
    two: "مسارا عمل",
    few: "{n} مسارات عمل",
    many: "{n} مسار عمل",
  },
  "change request": {
    one: "طلب تغيير واحد",
    two: "طلبا تغيير",
    few: "{n} طلبات تغيير",
    many: "{n} طلب تغيير",
  },
  decision: { one: "قرار واحد", two: "قراران", few: "{n} قرارات", many: "{n} قراراً" },
  link: { one: "رابط واحد", two: "رابطان", few: "{n} روابط", many: "{n} رابطاً" },
  error: { one: "خطأ واحد", two: "خطآن", few: "{n} أخطاء", many: "{n} خطأً" },
  "overdue activity": { one: "نشاط واحد", two: "نشاطان", few: "{n} أنشطة", many: "{n} نشاطاً" },
  // "... to fix": the thing counted is what must be put right (after "يجب إصلاح").
  thing: { one: "أمر واحد", two: "أمرين", few: "{n} أمور", many: "{n} أمراً" },
};
