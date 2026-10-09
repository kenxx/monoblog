-- 相册继续以 url/thumb_url 作为静态封面，原件与运动片段另存。
ALTER TABLE photos ADD COLUMN media_type TEXT NOT NULL DEFAULT 'image'
    CHECK(media_type IN ('image', 'live_photo', 'video'));
ALTER TABLE photos ADD COLUMN original_url TEXT NOT NULL DEFAULT '';
ALTER TABLE photos ADD COLUMN video_url TEXT NOT NULL DEFAULT '';
ALTER TABLE photos ADD COLUMN motion_original_url TEXT NOT NULL DEFAULT '';
ALTER TABLE photos ADD COLUMN duration_ms INTEGER CHECK(duration_ms IS NULL OR duration_ms >= 0);
