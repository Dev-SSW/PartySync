CREATE TABLE daily_attendance (
    group_id BIGINT NOT NULL,
    member_id BIGINT NOT NULL,
    target_date DATE NOT NULL,
    response VARCHAR(16) NOT NULL CHECK (response IN ('ATTENDING','DECLINED','UNDECIDED')),
    PRIMARY KEY (group_id,member_id,target_date),
    FOREIGN KEY (member_id,group_id) REFERENCES group_member(id,group_id) ON DELETE CASCADE
);
CREATE INDEX ix_daily_attendance_date ON daily_attendance(target_date);
