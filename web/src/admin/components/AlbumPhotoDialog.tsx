import { useRef, useState } from 'react';
import { IconPlayerPause, IconPlayerPlay } from '@tabler/icons-react';
import { AlbumMedia } from '../../components/AlbumMedia';
import { albumMediaDownloads, albumMediaLabel, albumMediaType } from '../../lib/album-presentation';
import type { PhotoDto } from '../api/client';
import { photoMedia } from '../lib/photo-presentation';
import { Dialog } from './Dialog';
import { Btn, ErrorText } from './ui';

export function AlbumPhotoDialog({ photo, onClose }: { photo: PhotoDto; onClose: () => void }) {
  const media = photoMedia(photo);
  const frame = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  async function toggleLive() {
    const video = frame.current?.querySelector('video');
    if (!video) return;
    setError('');
    if (!video.paused) {
      video.pause();
      setPlaying(false);
      return;
    }
    try {
      await video.play();
      setPlaying(true);
    } catch {
      setError('无法播放实况，请使用播放器或下载原件');
    }
  }
  return (
    <Dialog title={photo.caption || `${albumMediaLabel(media)} ${photo.id}`} onClose={onClose}>
      <div ref={frame} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}>
        <AlbumMedia media={media} alt={photo.caption || `照片 ${photo.id}`} />
      </div>
      {albumMediaType(media) === 'live_photo' && media.videoUrl && (
        <div className="mt-3 flex justify-center">
          <Btn
            icon={playing ? <IconPlayerPause size={16} /> : <IconPlayerPlay size={16} />}
            onClick={() => void toggleLive()}
          >
            {playing ? '暂停实况' : '播放实况'}
          </Btn>
        </div>
      )}
      <ErrorText message={error} />
      <div className="mt-4 flex flex-wrap justify-center gap-4 text-sm">
        {albumMediaDownloads(media).map((download) => (
          <a
            key={download.label}
            href={download.url}
            download
            className="text-neutral-600 underline underline-offset-4 hover:text-neutral-900"
          >
            {download.label}
          </a>
        ))}
      </div>
    </Dialog>
  );
}
