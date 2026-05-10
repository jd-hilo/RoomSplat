import { useMemo, useState } from 'react';
import { createScan } from '../lib/api';
import { navigate } from '../lib/routes';
import { Recorder } from '../components/Recorder';
import type { ProjectSourceType } from '../types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ArrowLeft, CheckCircle2, SlidersHorizontal, Upload } from 'lucide-react';

type Mode = 'record' | 'upload';

export function NewScanPage() {
  const [roomName, setRoomName] = useState('');
  const [mode, setMode] = useState<Mode>('record');
  const [recording, setRecording] = useState<Blob | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const selectedVideo = mode === 'record' ? recording : uploadFile;
  const canSubmit = Boolean(roomName.trim() && selectedVideo && !isSubmitting);
  const previewUrl = useMemo(() => (selectedVideo ? URL.createObjectURL(selectedVideo) : ''), [selectedVideo]);

  async function submit() {
    if (!selectedVideo) return;
    setIsSubmitting(true);
    setError('');
    try {
      const sourceType: ProjectSourceType = mode === 'record' ? 'recorded_video' : 'uploaded_video';
      const fileName = mode === 'record' ? `browser-recording.${recordingExtension(selectedVideo.type)}` : (uploadFile?.name || 'upload.mp4');
      const { project } = await createScan(roomName.trim(), sourceType, selectedVideo, fileName);
      navigate(`/projects/${project.id}/status`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create scan');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="mx-auto grid w-full max-w-5xl gap-5 px-1 py-7 sm:px-2 lg:py-9">
      <div className="rounded-lg border bg-background/80 p-5 shadow-sm backdrop-blur-xl sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Button variant="ghost" className="-ml-3 mb-3" onClick={() => navigate('/')}>
            <ArrowLeft />
            Dashboard
          </Button>
          <div className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <SlidersHorizontal className="size-4" />
            Walkthrough console
          </div>
          <h1 className="text-3xl font-semibold tracking-normal sm:text-4xl">New walkthrough</h1>
          <p className="mt-2 text-muted-foreground">Capture or upload a property walkthrough video for reconstruction.</p>
        </div>
        <Button disabled={!canSubmit} onClick={() => void submit()}>
          {isSubmitting ? 'Uploading...' : 'Submit scan'}
        </Button>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="grid gap-5">
          <Card>
            <CardHeader className="border-b pb-4">
              <CardTitle>Room details</CardTitle>
              <CardDescription>Name this property walkthrough so it is easy to find later.</CardDescription>
            </CardHeader>
            <CardContent className="pt-5">
              <label className="grid gap-2 text-sm font-medium">
                Room name
                <Input value={roomName} onChange={(event) => setRoomName(event.target.value)} placeholder="Living Room" />
              </label>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="border-b pb-4">
              <CardTitle>Capture source</CardTitle>
              <CardDescription>Use the Swift ARKit app for best results, or upload an existing walkthrough video.</CardDescription>
            </CardHeader>
            <CardContent className="pt-5">
              <Tabs value={mode} onValueChange={(value) => setMode(value as Mode)}>
                <TabsList className="grid w-full grid-cols-2 sm:w-80">
                  <TabsTrigger value="record">Record</TabsTrigger>
                  <TabsTrigger value="upload">Upload</TabsTrigger>
                </TabsList>
                <TabsContent value="record">
                  <Recorder onCapture={setRecording} />
                </TabsContent>
                <TabsContent value="upload">
                  <div className="grid gap-4 rounded-lg border bg-muted/35 p-4">
                    <label className="grid gap-2 text-sm font-medium">
                      Video file
                      <Input
                        type="file"
                        accept="video/mp4,video/quicktime,video/webm"
                        onChange={(event) => setUploadFile(event.target.files?.[0] || null)}
                      />
                    </label>
                    <p className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Upload className="size-4" />
                      Accepted formats: mp4, mov, webm. Maximum upload size: 200 MB.
                    </p>
                  </div>
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        </div>

        <Card className="h-fit">
          <CardHeader className="border-b pb-4">
            <CardTitle>Walkthrough checklist</CardTitle>
            <CardDescription>A slow overlapping route gives reconstruction and coverage inference more usable data.</CardDescription>
          </CardHeader>
          <CardContent className="pt-5">
            <ul className="grid gap-3 text-sm">
              {[
                'Walk every room, hallway, doorway, and outdoor area that should appear',
                'Record slowly and steadily, about 3-6 feet from surfaces',
                'Pause briefly at corners, door frames, stairs, and room transitions',
                'Use good lighting and avoid harsh glare',
                'Make overlapping perimeter passes before moving to the next space'
              ].map((tip) => (
                <li className="flex gap-2" key={tip}>
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                  <span className="text-muted-foreground">{tip}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      {previewUrl && (
        <Card>
          <CardHeader>
            <CardTitle>Preview</CardTitle>
          </CardHeader>
          <CardContent>
            <video className="aspect-video w-full rounded-md bg-zinc-950 object-contain" controls src={previewUrl} />
          </CardContent>
        </Card>
      )}

      {error && (
        <div className="rounded-md border border-destructive/25 bg-red-50 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}
    </main>
  );
}

function recordingExtension(mimeType: string) {
  if (mimeType.includes('mp4')) return 'mp4';
  if (mimeType.includes('quicktime')) return 'mov';
  return 'webm';
}
