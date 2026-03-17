package com.jansa.p6export;

import com.google.gson.Gson;
import net.sf.mpxj.*;
import net.sf.mpxj.writer.FileFormat;
import net.sf.mpxj.writer.UniversalProjectWriter;

import java.io.FileReader;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.*;

/**
 * CLI tool that converts CanonicalSchedule JSON → Primavera XER via MPXJ.
 *
 * Usage:
 *   java -jar p6-exporter.jar input.json output.xer
 */
public class P6Exporter {

    private static final int HOURS_PER_DAY = 8;

    public static void main(String[] args) {
        if (args.length < 2) {
            System.err.println("Usage: java -jar p6-exporter.jar <input.json> <output.xer>");
            System.exit(1);
        }

        String inputPath = args[0];
        String outputPath = args[1];

        try {
            // 1. Parse canonical JSON
            System.out.println("[P6Exporter] Reading: " + inputPath);
            CanonicalSchedule canonical;
            try (FileReader reader = new FileReader(inputPath)) {
                canonical = new Gson().fromJson(reader, CanonicalSchedule.class);
            }

            if (canonical == null || canonical.project == null) {
                System.err.println("[P6Exporter] ERROR: Invalid or empty canonical JSON.");
                System.exit(1);
                return;
            }

            // 2. Validate
            if (!"canonical_schedule_v1".equals(canonical.exportKind)) {
                System.err.println("[P6Exporter] WARNING: exportKind is '"
                    + canonical.exportKind + "', expected 'canonical_schedule_v1'.");
            }

            System.out.println("[P6Exporter] Project: " + canonical.project.name);
            System.out.println("[P6Exporter] WBS: " + size(canonical.wbsNodes)
                + " | Activities: " + size(canonical.activities)
                + " | Relationships: " + size(canonical.relationships));

            // 3. Convert to MPXJ ProjectFile
            ProjectFile projectFile = buildProjectFile(canonical);

            // 4. Write XER
            System.out.println("[P6Exporter] Writing XER: " + outputPath);
            new UniversalProjectWriter(FileFormat.XER).write(projectFile, outputPath);

            System.out.println("[P6Exporter] Done. XER exported successfully.");

        } catch (Exception e) {
            System.err.println("[P6Exporter] FATAL: " + e.getMessage());
            e.printStackTrace();
            System.exit(1);
        }
    }

    // ─── Core mapping ────────────────────────────────────────────────────────

    private static ProjectFile buildProjectFile(CanonicalSchedule canonical) {
        ProjectFile pf = new ProjectFile();

        // ── Project properties ───────────────────────────────────────────────
        ProjectProperties props = pf.getProjectProperties();
        props.setProjectTitle(canonical.project.name);
        props.setName(canonical.project.name);
        props.setMinutesPerDay(Integer.valueOf(HOURS_PER_DAY * 60));
        props.setMinutesPerWeek(Integer.valueOf(HOURS_PER_DAY * 5 * 60));

        if (canonical.project.startDate != null && !canonical.project.startDate.isEmpty()) {
            LocalDateTime startDt = parseDate(canonical.project.startDate);
            props.setStartDate(startDt);
        }

        // ── Calendar: 8h/day, Mon-Fri, 08:00-12:00 + 13:00-17:00 ────────────
        ProjectCalendar calendar = pf.addDefaultBaseCalendar();
        configureCalendar(calendar);
        pf.setDefaultCalendar(calendar);

        // ── Index maps ───────────────────────────────────────────────────────
        // canonicalObjectId → MPXJ Task
        Map<Integer, Task> taskByObjectId = new HashMap<>();
        // canonicalObjectId → MPXJ Task (for WBS summary tasks)
        Map<Integer, Task> wbsByObjectId = new HashMap<>();

        // ── Build WBS hierarchy ──────────────────────────────────────────────
        // Sort WBS nodes by orderIndex for deterministic output
        List<CanonicalSchedule.WBSNode> sortedWbs = new ArrayList<>(
            canonical.wbsNodes != null ? canonical.wbsNodes : Collections.emptyList()
        );
        sortedWbs.sort(Comparator.comparingInt(w -> w.orderIndex));

        // Build parent → children index
        Map<Integer, List<CanonicalSchedule.WBSNode>> childrenByParent = new LinkedHashMap<>();
        CanonicalSchedule.WBSNode rootWbs = null;

        for (CanonicalSchedule.WBSNode wbs : sortedWbs) {
            if (wbs.parentObjectId == null) {
                rootWbs = wbs;
            } else {
                childrenByParent
                    .computeIfAbsent(wbs.parentObjectId, k -> new ArrayList<>())
                    .add(wbs);
            }
        }

        // Create WBS tree recursively
        if (rootWbs != null) {
            Task rootTask = pf.addTask();
            rootTask.setName(rootWbs.name);
            rootTask.setWBS(rootWbs.wbsId);
            wbsByObjectId.put(rootWbs.objectId, rootTask);

            buildWBSChildren(rootTask, rootWbs.objectId, childrenByParent, wbsByObjectId);
        }

        // ── Add activities under their WBS ───────────────────────────────────
        // Group activities by wbsObjectId, sorted by orderIndex
        List<CanonicalSchedule.Activity> sortedActivities = new ArrayList<>(
            canonical.activities != null ? canonical.activities : Collections.emptyList()
        );
        sortedActivities.sort(Comparator
            .comparingInt((CanonicalSchedule.Activity a) -> a.wbsObjectId)
            .thenComparingInt(a -> a.orderIndex));

        for (CanonicalSchedule.Activity act : sortedActivities) {
            Task parentWbs = wbsByObjectId.get(act.wbsObjectId);
            if (parentWbs == null) {
                System.err.println("[P6Exporter] WARNING: Activity '"
                    + act.activityId + "' references unknown WBS objectId " + act.wbsObjectId);
                // Add to project root as fallback
                parentWbs = pf.addTask();
                parentWbs.setName("(orphan)");
            }

            Task task = parentWbs.addTask();
            task.setName(act.name);
            task.setActivityID(act.activityId);

            // Duration: convert hours → MPXJ Duration
            double durationHours = Math.max(0, act.durationHours);
            task.setDuration(Duration.getInstance(durationHours, TimeUnit.HOURS));

            // Store for relationship mapping
            taskByObjectId.put(act.objectId, task);
        }

        // ── Add relationships ────────────────────────────────────────────────
        if (canonical.relationships != null) {
            for (CanonicalSchedule.Relationship rel : canonical.relationships) {
                Task pred = taskByObjectId.get(rel.predActivityObjectId);
                Task succ = taskByObjectId.get(rel.succActivityObjectId);

                if (pred == null || succ == null) {
                    System.err.println("[P6Exporter] WARNING: Relationship objectId "
                        + rel.objectId + " references missing activity.");
                    continue;
                }

                RelationType mpxjType = mapRelationType(rel.type);
                Duration lag = Duration.getInstance(rel.lagHours, TimeUnit.HOURS);

                succ.addPredecessor(new Relation.Builder()
                    .targetTask(pred)
                    .type(mpxjType)
                    .lag(lag)
                );
            }
        }

        // ── Activity codes ───────────────────────────────────────────────────
        mapActivityCodes(pf, canonical, taskByObjectId);

        return pf;
    }

    // ─── Calendar configuration ──────────────────────────────────────────────

    private static void configureCalendar(ProjectCalendar calendar) {
        // Standard 5-day work week
        calendar.setWorkingDay(DayOfWeek.MONDAY, true);
        calendar.setWorkingDay(DayOfWeek.TUESDAY, true);
        calendar.setWorkingDay(DayOfWeek.WEDNESDAY, true);
        calendar.setWorkingDay(DayOfWeek.THURSDAY, true);
        calendar.setWorkingDay(DayOfWeek.FRIDAY, true);
        calendar.setWorkingDay(DayOfWeek.SATURDAY, false);
        calendar.setWorkingDay(DayOfWeek.SUNDAY, false);

        // 8h/day: 08:00–12:00 + 13:00–17:00 (1h lunch break)
        for (DayOfWeek day : new DayOfWeek[]{
            DayOfWeek.MONDAY, DayOfWeek.TUESDAY, DayOfWeek.WEDNESDAY,
            DayOfWeek.THURSDAY, DayOfWeek.FRIDAY
        }) {
            ProjectCalendarHours hours = calendar.addCalendarHours(day);
            hours.add(new LocalTimeRange(LocalTime.of(8, 0), LocalTime.of(12, 0)));
            hours.add(new LocalTimeRange(LocalTime.of(13, 0), LocalTime.of(17, 0)));
        }

        // Use setCalendarMinutesPerDay/Week (not setMinutesPerDay which is on ProjectProperties)
        calendar.setCalendarMinutesPerDay(Integer.valueOf(HOURS_PER_DAY * 60));
        calendar.setCalendarMinutesPerWeek(Integer.valueOf(HOURS_PER_DAY * 5 * 60));
    }

    // ─── WBS tree builder ────────────────────────────────────────────────────

    private static void buildWBSChildren(
        Task parent,
        int parentObjectId,
        Map<Integer, List<CanonicalSchedule.WBSNode>> childrenByParent,
        Map<Integer, Task> wbsByObjectId
    ) {
        List<CanonicalSchedule.WBSNode> children = childrenByParent.get(parentObjectId);
        if (children == null) return;

        for (CanonicalSchedule.WBSNode child : children) {
            Task childTask = parent.addTask();
            childTask.setName(child.name);
            childTask.setWBS(child.wbsId);
            wbsByObjectId.put(child.objectId, childTask);

            // Recurse
            buildWBSChildren(childTask, child.objectId, childrenByParent, wbsByObjectId);
        }
    }

    // ─── Activity codes → MPXJ ActivityCode fields ──────────────────────────

    private static void mapActivityCodes(
        ProjectFile pf,
        CanonicalSchedule canonical,
        Map<Integer, Task> taskByObjectId
    ) {
        if (canonical.activityCodeTypes == null || canonical.activityCodes == null
            || canonical.activityCodeAssignments == null) return;

        // Build indexes
        Map<Integer, CanonicalSchedule.ActivityCodeType> codeTypeById = new HashMap<>();
        for (CanonicalSchedule.ActivityCodeType ct : canonical.activityCodeTypes) {
            codeTypeById.put(ct.objectId, ct);
        }

        Map<Integer, CanonicalSchedule.ActivityCode> codeById = new HashMap<>();
        for (CanonicalSchedule.ActivityCode c : canonical.activityCodes) {
            codeById.put(c.objectId, c);
        }

        // Create MPXJ ActivityCode types using Builder pattern
        Map<Integer, ActivityCode> mpxjCodeTypeMap = new HashMap<>();
        int codeTypeUid = 1000;
        for (CanonicalSchedule.ActivityCodeType ct : canonical.activityCodeTypes) {
            ActivityCode mpxjCodeType = new ActivityCode.Builder(pf)
                .uniqueID(Integer.valueOf(codeTypeUid++))
                .name(ct.name)
                .build();
            pf.getActivityCodes().add(mpxjCodeType);
            mpxjCodeTypeMap.put(ct.objectId, mpxjCodeType);
        }

        // Create code values using Builder pattern
        Map<Integer, ActivityCodeValue> mpxjCodeValueMap = new HashMap<>();
        int codeValueUid = 2000;
        for (CanonicalSchedule.ActivityCode code : canonical.activityCodes) {
            ActivityCode parentType = mpxjCodeTypeMap.get(code.codeTypeObjectId);
            if (parentType == null) continue;

            ActivityCodeValue value = new ActivityCodeValue.Builder(pf)
                .uniqueID(Integer.valueOf(codeValueUid++))
                .type(parentType)
                .name(code.value)
                .build();
            parentType.addValue(value);
            mpxjCodeValueMap.put(code.objectId, value);
        }

        // Assign codes to activities
        for (CanonicalSchedule.ActivityCodeAssignment assign : canonical.activityCodeAssignments) {
            Task task = taskByObjectId.get(assign.activityObjectId);
            ActivityCodeValue value = mpxjCodeValueMap.get(assign.codeObjectId);
            if (task == null || value == null) continue;

            task.addActivityCode(value);
        }
    }

    // ─── Helpers ─────────────────────────────────────────────────────────────

    private static RelationType mapRelationType(String type) {
        if (type == null) return RelationType.FINISH_START;
        switch (type) {
            case "FS": return RelationType.FINISH_START;
            case "SS": return RelationType.START_START;
            case "FF": return RelationType.FINISH_FINISH;
            case "SF": return RelationType.START_FINISH;
            default:   return RelationType.FINISH_START;
        }
    }

    private static LocalDateTime parseDate(String dateStr) {
        if (dateStr == null || dateStr.isEmpty()) return null;
        try {
            LocalDate ld = LocalDate.parse(dateStr, DateTimeFormatter.ISO_LOCAL_DATE);
            return ld.atTime(8, 0);
        } catch (Exception e) {
            System.err.println("[P6Exporter] WARNING: Could not parse date '" + dateStr + "'");
            return null;
        }
    }

    private static int size(List<?> list) {
        return list != null ? list.size() : 0;
    }
}
