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
};
