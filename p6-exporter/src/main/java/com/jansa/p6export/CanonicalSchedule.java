package com.jansa.p6export;

import java.util.List;

/**
 * Java POJOs mirroring the TypeScript CanonicalSchedule JSON contract.
 * Parsed by Gson from the exported canonical JSON file.
 */
public class CanonicalSchedule {

    public String exportKind;
    public int schemaVersion;
    public Project project;
    public List<WBSNode> wbsNodes;
    public List<Activity> activities;
    public List<Relationship> relationships;
    public List<ActivityCodeType> activityCodeTypes;
    public List<ActivityCode> activityCodes;
    public List<ActivityCodeAssignment> activityCodeAssignments;
    public List<UDFType> udfTypes;
    public List<UDFValue> udfValues;

    // ─── Nested types ────────────────────────────────────────────────────────

    public static class TimeConfig {
        public int hoursPerDay;
        public String workdayStart;
        public String workdayEnd;
    }

    public static class Project {
        public int objectId;
        public String projectId;
        public String name;
        public String startDate;   // "YYYY-MM-DD"
        public String dataDate;    // "YYYY-MM-DD" (optional)
        public TimeConfig timeConfig;
    }

    public static class WBSNode {
        public int objectId;
        public String wbsId;
        public String name;
        public Integer parentObjectId;  // null = root
        public int orderIndex;
        public String kind;             // "LOCATION" | "SEQUENCE"
    }

    public static class Activity {
        public int objectId;
        public String activityId;
        public String name;
        public int wbsObjectId;
        public int durationHours;
        public int orderIndex;
    }

    public static class Relationship {
        public int objectId;
        public int predActivityObjectId;
        public int succActivityObjectId;
        public String type;          // "FS" | "SS" | "FF" | "SF"
        public int lagHours;
    }

    public static class ActivityCodeType {
        public int objectId;
        public String name;
    }

    public static class ActivityCode {
        public int objectId;
        public int codeTypeObjectId;
        public String value;
    }

    public static class ActivityCodeAssignment {
        public int activityObjectId;
        public int codeObjectId;
    }

    public static class UDFType {
        public int objectId;
        public String title;
        public String dataType;
        public String subjectArea;
    }

    public static class UDFValue {
        public int udfTypeObjectId;
        public int entityObjectId;
        public String textValue;
        public Double doubleValue;
        public Integer integerValue;
    }
}
