import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { BlindSpotInference, ProcessingJob, Project, UploadedVideo } from '../types/domain.js';

interface StoreData {
  projects: Project[];
  jobs: ProcessingJob[];
  videos: UploadedVideo[];
  inferences: BlindSpotInference[];
}

const emptyData = (): StoreData => ({
  projects: [],
  jobs: [],
  videos: [],
  inferences: []
});

export class JsonStore {
  private data: StoreData = emptyData();
  private ready: Promise<void>;

  constructor(private readonly filePath: string) {
    this.ready = this.load();
  }

  async allProjects() {
    await this.ready;
    return [...this.data.projects].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getProject(id: string) {
    await this.ready;
    return this.data.projects.find((project) => project.id === id);
  }

  async getProjectDetails(id: string) {
    await this.ready;
    const project = this.data.projects.find((item) => item.id === id);
    if (!project) return undefined;
    const video = this.data.videos.find((item) => item.projectId === id);
    return {
      ...project,
      sourceVideoUrl: video ? `/uploads/${path.basename(video.filePath)}` : undefined,
      job: this.data.jobs.find((job) => job.projectId === id),
      inferences: this.data.inferences.filter((item) => item.projectId === id)
    };
  }

  async addProject(project: Project) {
    await this.ready;
    this.data.projects.push(project);
    await this.persist();
    return project;
  }

  async updateProject(id: string, patch: Partial<Project>) {
    await this.ready;
    const project = this.data.projects.find((item) => item.id === id);
    if (!project) return undefined;
    Object.assign(project, patch, { updatedAt: new Date().toISOString() });
    await this.persist();
    return project;
  }

  async deleteProject(id: string) {
    await this.ready;
    this.data.projects = this.data.projects.filter((item) => item.id !== id);
    this.data.jobs = this.data.jobs.filter((item) => item.projectId !== id);
    this.data.videos = this.data.videos.filter((item) => item.projectId !== id);
    this.data.inferences = this.data.inferences.filter((item) => item.projectId !== id);
    await this.persist();
  }

  async addJob(job: ProcessingJob) {
    await this.ready;
    this.data.jobs.push(job);
    await this.persist();
    return job;
  }

  async getJobByProject(projectId: string) {
    await this.ready;
    return this.data.jobs.find((job) => job.projectId === projectId);
  }

  async updateJob(id: string, patch: Partial<ProcessingJob>) {
    await this.ready;
    const job = this.data.jobs.find((item) => item.id === id);
    if (!job) return undefined;
    Object.assign(job, patch, { updatedAt: new Date().toISOString() });
    await this.persist();
    return job;
  }

  async addVideo(video: UploadedVideo) {
    await this.ready;
    this.data.videos.push(video);
    await this.persist();
    return video;
  }

  async getVideoByProject(projectId: string) {
    await this.ready;
    return this.data.videos.find((video) => video.projectId === projectId);
  }

  async getInferences(projectId: string) {
    await this.ready;
    return this.data.inferences.filter((item) => item.projectId === projectId);
  }

  async setInferences(projectId: string, inferences: BlindSpotInference[]) {
    await this.ready;
    this.data.inferences = this.data.inferences.filter((item) => item.projectId !== projectId);
    this.data.inferences.push(...inferences);
    await this.persist();
  }

  private async load() {
    await mkdir(path.dirname(this.filePath), { recursive: true });
    try {
      this.data = JSON.parse(await readFile(this.filePath, 'utf8')) as StoreData;
    } catch {
      this.data = emptyData();
      await this.persist();
    }
  }

  private async persist() {
    await writeFile(this.filePath, JSON.stringify(this.data, null, 2));
  }
}
