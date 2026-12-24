CREATE TABLE daily_clicks (
	day TEXT NOT NULL,
	link_path TEXT NOT NULL,
	clicks INTEGER NOT NULL CHECK (clicks >= 0),
	PRIMARY KEY (day, link_path)
) WITHOUT ROWID;
