import { IconAdjustmentsHorizontal } from '@tabler/icons-react';

export function PhotoInspector({ id, hidden = false }: { id: string; hidden?: boolean }) {
  return (
    <aside className="photo-inspector" id={id} aria-labelledby={id + '-title'} hidden={hidden} data-photo-inspector="">
      <h2 id={id + '-title'}>
        <IconAdjustmentsHorizontal aria-hidden="true" size={17} /> <span>媒体信息</span>
        <span className="photo-inspector-index" aria-hidden="true">
          INSPECTOR
        </span>
      </h2>
      <section className="photo-histogram" data-photo-histogram="">
        <header>
          <h3>
            直方图 <small>HISTOGRAM</small>
          </h3>
          <div role="group" aria-label="直方图模式">
            <button type="button" data-histogram-mode="rgb" aria-pressed="true">
              RGB
            </button>
            <button type="button" data-histogram-mode="luma" aria-pressed="false">
              亮度
            </button>
          </div>
        </header>
        <canvas width="440" height="124" hidden role="img" aria-label="图像 RGB 像素分布：左侧暗部，右侧亮部" />
        <p data-histogram-status="" role="status" />
        <div className="photo-histogram-axis" aria-hidden="true">
          <span>暗部</span>
          <span>亮部</span>
        </div>
      </section>
      <dl className="photo-exposure-strip" data-photo-exposure="" aria-label="曝光速览" hidden />
      <section>
        <h3>
          文件信息 <small>FILE</small>
        </h3>
        <dl data-photo-basics="" />
      </section>
      <section data-photo-exif-section="">
        <h3>
          拍摄参数 / EXIF <small>CAPTURE</small>
        </h3>
        <p data-photo-exif-status="" role="status" />
        <dl data-photo-exif="" />
      </section>
      <section className="photo-map">
        <h3>
          拍摄地点 <small>LOCATION</small>
        </h3>
        <p data-photo-map-status="" />
        <div data-photo-map="" hidden>
          <div className="photo-map-frame" data-photo-map-frame="" />
          <div className="photo-map-footer">
            <div>
              <strong data-photo-map-name="" />
              <small data-photo-map-coordinates="" />
            </div>
            <a data-photo-map-link="" target="_blank" rel="noopener noreferrer">
              打开地图 ↗
            </a>
          </div>
          <p className="photo-map-credit">公开的约略位置 · 底图 Natural Earth</p>
        </div>
      </section>
    </aside>
  );
}
