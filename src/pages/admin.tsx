import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table';
import React, { useCallback, useState, useEffect } from 'react';
import { useSession, signIn, signOut } from 'next-auth/react';
import type { GetServerSideProps } from 'next';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/router';
import AtsPipeline from '../components/admin/AtsPipeline';
import AtsSettings from '../components/admin/AtsSettings';
import {
  AdminWorkspace,
  ComingSoon,
  WorkspaceOverview,
  adminHref,
  adminSection,
} from '../components/admin/AdminWorkspace';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { interviewsEnabled } from '../server/interview/feature';
import { INTERVIEW_WRITE_HEADERS } from '../types/interview';
import adminTheme from '../components/admin/admin-theme.module.css';

const InterviewSettings = dynamic(
  () => import('../components/admin/InterviewSettings'),
);

interface AdminProps {
  interviewEnabled: boolean;
}

export const getServerSideProps: GetServerSideProps<AdminProps> = async () => ({
  props: { interviewEnabled: interviewsEnabled() },
});

interface WaitlistMember {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

interface SoftwareDeveloper {
  id: string;
  fullName: string;
  email: string;
  graduatingYear: number;
  majors: string;
  minors?: string;
  github?: string;
  linkedIn?: string;
  resumeLink: string;
  hoursPerWeek: number;
  whyBuild: string;
  projectExperience: string;
  technologyToLearn: string;
  previouslyApplied: boolean;
  previousApplicationDate?: string;
  createdAt: string;
}

interface ProductManager {
  id: string;
  fullName: string;
  email: string;
  graduatingYear: number;
  majors: string;
  minors?: string;
  linkedIn?: string;
  resumeLink: string;
  hoursPerWeek: number;
  whyBuild: string;
  leadershipExperience: string;
  excitingTechnology: string;
  previouslyApplied: boolean;
  previousApplicationDate?: string;
  createdAt: string;
}

interface AdminData {
  waitlist: WaitlistMember[];
  softwareDevelopers: SoftwareDeveloper[];
  productManagers: ProductManager[];
}

interface DeleteModalState {
  isOpen: boolean;
  type: 'waitlist' | 'software_developer' | 'product_manager' | null;
  id: string | null;
  name: string;
  isDeleteAll: boolean;
}

// Trash Icon Component
const TrashIcon = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    className="h-5 w-5"
    fill="none"
    viewBox="0 0 24 24"
    stroke="currentColor"
    strokeWidth={2}
  >
    <path
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
    />
  </svg>
);

export default function AdminDashboard({ interviewEnabled }: AdminProps) {
  const { status } = useSession();
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [data, setData] = useState<AdminData | null>(null);
  const [dataLoading, setDataLoading] = useState(true);
  const [sdApplicationStatus, setSdApplicationStatus] = useState(false);
  const [pmApplicationStatus, setPmApplicationStatus] = useState(false);
  const [statusLoaded, setStatusLoaded] = useState(false);
  const [statusSaving, setStatusSaving] = useState(false);
  const [statusError, setStatusError] = useState('');
  const section = adminSection(router.query.section, interviewEnabled);
  const { view } = router.query;
  const applicationView = view === 'sd' || view === 'pm' ? view : 'status';
  const atsView = view === 'settings' ? 'settings' : 'pipeline';
  const [deleteModal, setDeleteModal] = useState<DeleteModalState>({
    isOpen: false,
    type: null,
    id: null,
    name: '',
    isDeleteAll: false,
  });
  const [isDeleting, setIsDeleting] = useState(false);

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/data');
      if (res.ok) {
        const data = await res.json();
        setData(data);
      }
    } catch (error) {
      console.error('Error fetching data:', error);
    } finally {
      setDataLoading(false);
    }
  }, []);

  const fetchApplicationStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/status');
      if (!res.ok) throw new Error('Could not load application status.');
      const data = await res.json();
      setSdApplicationStatus(data.softwareDeveloper);
      setPmApplicationStatus(data.productManager);
      setStatusLoaded(true);
    } catch (error) {
      setStatusError('Could not load application status.');
    }
  }, []);

  useEffect(() => {
    if (status === 'authenticated') {
      void fetchData();
      void fetchApplicationStatus();
    }
  }, [status, fetchData, fetchApplicationStatus]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');

    const result = await signIn('credentials', {
      password,
      redirect: false,
    });

    setIsLoading(false);

    if (result?.error) {
      setError('Incorrect password');
    }
  };

  const handleStatusToggle = async (
    role: 'software_developer' | 'product_manager',
  ) => {
    if (!statusLoaded || statusSaving) return;
    setStatusError('');
    setStatusSaving(true);
    try {
      const currentStatus =
        role === 'software_developer'
          ? sdApplicationStatus
          : pmApplicationStatus;
      const res = await fetch('/api/admin/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role, isOpen: !currentStatus }),
      });
      if (!res.ok) throw new Error('Could not update application status.');
      const { isOpen } = await res.json();
      if (role === 'software_developer') setSdApplicationStatus(isOpen);
      else setPmApplicationStatus(isOpen);
      if (isOpen)
        void router.push(
          adminHref(
            'applications',
            role === 'software_developer' ? 'sd' : 'pm',
          ),
          undefined,
          { shallow: true },
        );
      void fetchData();
    } catch {
      setStatusError('Could not update application status.');
    } finally {
      setStatusSaving(false);
    }
  };

  const openDeleteModal = (
    type: 'waitlist' | 'software_developer' | 'product_manager',
    id: string | null,
    name: string,
    isDeleteAll: boolean = false,
  ) => {
    setDeleteModal({
      isOpen: true,
      type,
      id,
      name,
      isDeleteAll,
    });
  };

  const closeDeleteModal = () => {
    setDeleteModal({
      isOpen: false,
      type: null,
      id: null,
      name: '',
      isDeleteAll: false,
    });
  };

  const handleDelete = async () => {
    if (!deleteModal.type) return;

    setIsDeleting(true);
    try {
      const res = await fetch('/api/admin/delete', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          ...INTERVIEW_WRITE_HEADERS,
        },
        body: JSON.stringify({
          type: deleteModal.type,
          id: deleteModal.id,
          deleteAll: deleteModal.isDeleteAll,
        }),
      });

      if (res.ok) {
        fetchData();
        closeDeleteModal();
      } else {
        const errorData = await res.json();
        alert(errorData.error || 'Failed to delete');
      }
    } catch (error) {
      console.error('Error deleting:', error);
      alert('Failed to delete. Please try again.');
    } finally {
      setIsDeleting(false);
    }
  };

  const exportToCSV = (rows: Record<string, unknown>[], filename: string) => {
    if (rows.length === 0) return;
    const headers = Object.keys(rows[0]);
    const csvContent = [
      headers.join(','),
      ...rows.map((row) =>
        headers
          .map((h) => {
            const val = String(row[h] ?? '');
            if (val.includes(',') || val.includes('"') || val.includes('\n')) {
              return `"${val.replace(/"/g, '""')}"`;
            }
            return val;
          })
          .join(','),
      ),
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const getTypeDisplayName = (type: string | null) => {
    switch (type) {
      case 'waitlist':
        return 'waitlist members';
      case 'software_developer':
        return 'software developer applications';
      case 'product_manager':
        return 'product manager applications';
      default:
        return 'records';
    }
  };

  if (status === 'loading') {
    return (
      <div className="min-h-screen bg-card flex items-center justify-center">
        <div className="text-primary font-montserrat text-xl">Loading...</div>
      </div>
    );
  }

  return (
    <div className={`${adminTheme.theme} font-montserrat`}>
      <Dialog
        open={deleteModal.isOpen}
        onOpenChange={(open) => {
          if (!open && !isDeleting) closeDeleteModal();
        }}
      >
        <DialogContent
          className={`${adminTheme.theme} w-[calc(100%-2rem)] rounded-lg font-montserrat`}
        >
          <DialogHeader>
            <DialogTitle>Confirm Delete</DialogTitle>
            <DialogDescription>
              {deleteModal.isDeleteAll ? (
                <>
                  Are you sure you want to delete{' '}
                  <strong>all {getTypeDisplayName(deleteModal.type)}</strong>?
                </>
              ) : (
                <>
                  Are you sure you want to delete{' '}
                  <strong>{deleteModal.name}</strong>?
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <Alert variant="destructive">
            <AlertDescription>
              {deleteModal.type !== 'waitlist' && (
                <>
                  Deleting applications also permanently deletes their interview
                  evaluations, scores and notes.{' '}
                </>
              )}
              This action cannot be undone.
            </AlertDescription>
          </Alert>
          <DialogFooter className="gap-2 sm:space-x-0">
            <Button
              variant="outline"
              onClick={closeDeleteModal}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={isDeleting}
            >
              {isDeleting ? 'Deleting...' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {status !== 'authenticated' && (
        <main className="grid min-h-screen place-items-center bg-muted/40 p-4">
          <Card className="w-full max-w-sm">
            <CardHeader>
              <CardTitle>Admin Access Required</CardTitle>
            </CardHeader>
            <CardContent className="px-5 pb-5">
              <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="password">Enter Password</Label>
                  <Input
                    type="password"
                    id="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full"
                    placeholder="Enter admin password"
                    autoFocus
                  />
                </div>
                {error && (
                  <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}
                <Button
                  variant="default"
                  size="sm"
                  type="submit"
                  disabled={isLoading}
                  className="w-full"
                >
                  {isLoading ? 'Authenticating...' : 'Access Dashboard'}
                </Button>
              </form>
            </CardContent>
          </Card>
        </main>
      )}

      {status === 'authenticated' && (
        <AdminWorkspace
          section={section}
          interviewEnabled={interviewEnabled}
          onSignOut={() => {
            void signOut({ redirect: false }).then(() => router.push('/'));
          }}
        >
          {section === 'dashboard' && (
            <WorkspaceOverview
              softwareDevelopers={data?.softwareDevelopers.length}
              productManagers={data?.productManagers.length}
              waitlist={data?.waitlist.length}
              loading={dataLoading}
            />
          )}
          {section === 'applications' && (
            <Tabs
              value={applicationView}
              onValueChange={(next) =>
                void router.push(adminHref('applications', next), undefined, {
                  shallow: true,
                })
              }
            >
              <TabsList
                aria-label="Application settings"
                className="h-auto max-w-full flex-wrap justify-start"
              >
                <TabsTrigger value="status">Status</TabsTrigger>
                <TabsTrigger value="sd">Software Developers</TabsTrigger>
                <TabsTrigger value="pm">Product Managers</TabsTrigger>
              </TabsList>
              <TabsContent value="status">
                <Card>
                  <CardHeader>
                    <CardTitle>Application Status</CardTitle>
                  </CardHeader>
                  <CardContent className="flex flex-col divide-y px-5 pb-3">
                    {(
                      [
                        {
                          role: 'software_developer',
                          label: 'Software Developer',
                          open: sdApplicationStatus,
                        },
                        {
                          role: 'product_manager',
                          label: 'Product Manager',
                          open: pmApplicationStatus,
                        },
                      ] as const
                    ).map(({ role, label, open }) => (
                      <div
                        key={role}
                        className="flex flex-wrap items-center justify-between gap-3 py-4"
                      >
                        <div className="flex items-center gap-3">
                          <Label
                            htmlFor={`status-${role}`}
                            className="text-sm font-medium"
                          >
                            {label}
                          </Label>
                          {statusLoaded && (
                            <Badge variant={open ? 'default' : 'secondary'}>
                              {open ? 'Open' : 'Closed'}
                            </Badge>
                          )}
                        </div>
                        <Switch
                          id={`status-${role}`}
                          checked={open}
                          disabled={!statusLoaded || statusSaving}
                          onCheckedChange={() => void handleStatusToggle(role)}
                        />
                      </div>
                    ))}
                    {statusError && (
                      <Alert variant="destructive">
                        <AlertDescription>{statusError}</AlertDescription>
                      </Alert>
                    )}
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="sd">
                <Card>
                  <div className="p-6 space-y-6">
                    {data?.softwareDevelopers &&
                      data.softwareDevelopers.length > 0 && (
                        <div className="flex flex-wrap gap-3">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              exportToCSV(
                                data.softwareDevelopers as unknown as Record<
                                  string,
                                  unknown
                                >[],
                                'software-developers.csv',
                              )
                            }
                          >
                            Export CSV
                          </Button>
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() =>
                              openDeleteModal(
                                'software_developer',
                                null,
                                '',
                                true,
                              )
                            }
                          >
                            Delete All
                          </Button>
                        </div>
                      )}
                    {data?.softwareDevelopers.map((dev) => (
                      <div
                        key={dev.id}
                        className="border border-border rounded-lg p-6 hover:shadow-lg transition-shadow relative"
                      >
                        {/* Delete Button */}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            openDeleteModal(
                              'software_developer',
                              dev.id,
                              dev.fullName,
                            )
                          }
                          className="absolute top-4 right-4 text-destructive"
                          title="Delete"
                        >
                          <TrashIcon />
                        </Button>

                        <div className="flex justify-between items-start mb-4 pr-12">
                          <div>
                            <h3 className="text-xl font-semibold text-primary">
                              {dev.fullName}
                            </h3>
                            <p className="text-muted-foreground">{dev.email}</p>
                          </div>
                          <span className="px-3 py-1 bg-blue-100 text-blue-800 rounded-full text-sm font-medium">
                            Class of {dev.graduatingYear}
                          </span>
                        </div>

                        {/* Previously Applied Info */}
                        {dev.previouslyApplied && (
                          <div className="mb-4 p-3 bg-yellow-50 border border-yellow-200 rounded-lg">
                            <span className="text-yellow-800 font-medium">
                              Previously Applied: Yes
                              {dev.previousApplicationDate && (
                                <span className="ml-2">
                                  ({dev.previousApplicationDate})
                                </span>
                              )}
                            </span>
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-4 mb-4">
                          <div>
                            <span className="font-semibold">Major(s):</span>{' '}
                            {dev.majors}
                          </div>
                          {dev.minors && (
                            <div>
                              <span className="font-semibold">Minor(s):</span>{' '}
                              {dev.minors}
                            </div>
                          )}
                          <div>
                            <span className="font-semibold">Hours/Week:</span>{' '}
                            {dev.hoursPerWeek}
                          </div>
                          {dev.github && (
                            <div>
                              <span className="font-semibold">GitHub:</span>{' '}
                              <a
                                href={dev.github}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-blue-600 hover:underline"
                              >
                                {dev.github}
                              </a>
                            </div>
                          )}
                          {dev.linkedIn && (
                            <div>
                              <span className="font-semibold">LinkedIn:</span>{' '}
                              <a
                                href={dev.linkedIn}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-blue-600 hover:underline"
                              >
                                {dev.linkedIn}
                              </a>
                            </div>
                          )}
                          <div>
                            <span className="font-semibold">Resume:</span>{' '}
                            <a
                              href={dev.resumeLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-600 hover:underline"
                            >
                              View
                            </a>
                          </div>
                        </div>
                        <div className="space-y-3">
                          <div>
                            <h4 className="font-semibold text-primary mb-1">
                              Why BUILD?
                            </h4>
                            <p className="text-foreground whitespace-pre-wrap">
                              {dev.whyBuild}
                            </p>
                          </div>
                          <div>
                            <h4 className="font-semibold text-primary mb-1">
                              Project Experience
                            </h4>
                            <p className="text-foreground whitespace-pre-wrap">
                              {dev.projectExperience}
                            </p>
                          </div>
                          <div>
                            <h4 className="font-semibold text-primary mb-1">
                              Technology to Learn
                            </h4>
                            <p className="text-foreground whitespace-pre-wrap">
                              {dev.technologyToLearn}
                            </p>
                          </div>
                        </div>
                        <div className="mt-4 text-sm text-muted-foreground">
                          Applied:{' '}
                          {new Date(dev.createdAt).toLocaleDateString()}
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              </TabsContent>
              <TabsContent value="pm">
                <Card>
                  <div className="p-6 space-y-6">
                    {data?.productManagers &&
                      data.productManagers.length > 0 && (
                        <div className="flex flex-wrap gap-3">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              exportToCSV(
                                data.productManagers as unknown as Record<
                                  string,
                                  unknown
                                >[],
                                'product-managers.csv',
                              )
                            }
                          >
                            Export CSV
                          </Button>
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() =>
                              openDeleteModal('product_manager', null, '', true)
                            }
                          >
                            Delete All
                          </Button>
                        </div>
                      )}
                    {data?.productManagers.map((pm) => (
                      <div
                        key={pm.id}
                        className="border border-border rounded-lg p-6 hover:shadow-lg transition-shadow relative"
                      >
                        {/* Delete Button */}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            openDeleteModal(
                              'product_manager',
                              pm.id,
                              pm.fullName,
                            )
                          }
                          className="absolute top-4 right-4 text-destructive"
                          title="Delete"
                        >
                          <TrashIcon />
                        </Button>

                        <div className="flex justify-between items-start mb-4 pr-12">
                          <div>
                            <h3 className="text-xl font-semibold text-primary">
                              {pm.fullName}
                            </h3>
                            <p className="text-muted-foreground">{pm.email}</p>
                          </div>
                          <span className="px-3 py-1 bg-green-100 text-green-800 rounded-full text-sm font-medium">
                            Class of {pm.graduatingYear}
                          </span>
                        </div>

                        {/* Previously Applied Info */}
                        {pm.previouslyApplied && (
                          <div className="mb-4 p-3 bg-yellow-50 border border-yellow-200 rounded-lg">
                            <span className="text-yellow-800 font-medium">
                              Previously Applied: Yes
                              {pm.previousApplicationDate && (
                                <span className="ml-2">
                                  ({pm.previousApplicationDate})
                                </span>
                              )}
                            </span>
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-4 mb-4">
                          <div>
                            <span className="font-semibold">Major(s):</span>{' '}
                            {pm.majors}
                          </div>
                          {pm.minors && (
                            <div>
                              <span className="font-semibold">Minor(s):</span>{' '}
                              {pm.minors}
                            </div>
                          )}
                          <div>
                            <span className="font-semibold">Hours/Week:</span>{' '}
                            {pm.hoursPerWeek}
                          </div>
                          {pm.linkedIn && (
                            <div>
                              <span className="font-semibold">LinkedIn:</span>{' '}
                              <a
                                href={pm.linkedIn}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-blue-600 hover:underline"
                              >
                                {pm.linkedIn}
                              </a>
                            </div>
                          )}
                          <div>
                            <span className="font-semibold">Resume:</span>{' '}
                            <a
                              href={pm.resumeLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-600 hover:underline"
                            >
                              View
                            </a>
                          </div>
                        </div>
                        <div className="space-y-3">
                          <div>
                            <h4 className="font-semibold text-primary mb-1">
                              Why BUILD?
                            </h4>
                            <p className="text-foreground whitespace-pre-wrap">
                              {pm.whyBuild}
                            </p>
                          </div>
                          <div>
                            <h4 className="font-semibold text-primary mb-1">
                              Leadership Experience
                            </h4>
                            <p className="text-foreground whitespace-pre-wrap">
                              {pm.leadershipExperience}
                            </p>
                          </div>
                          <div>
                            <h4 className="font-semibold text-primary mb-1">
                              Exciting Technology
                            </h4>
                            <p className="text-foreground whitespace-pre-wrap">
                              {pm.excitingTechnology}
                            </p>
                          </div>
                        </div>
                        <div className="mt-4 text-sm text-muted-foreground">
                          Applied: {new Date(pm.createdAt).toLocaleDateString()}
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              </TabsContent>
            </Tabs>
          )}
          {section === 'waitlist' && (
            <Card className="overflow-hidden">
              <div>
                <div className="overflow-x-auto">
                  <Table className="min-w-full">
                    <TableHeader className="bg-muted/50">
                      <TableRow>
                        <TableHead className="px-6 py-4 text-left">
                          Name
                        </TableHead>
                        <TableHead className="px-6 py-4 text-left">
                          Email
                        </TableHead>
                        <TableHead className="px-6 py-4 text-left">
                          Joined
                        </TableHead>
                        <TableHead className="px-6 py-4 text-center w-20">
                          Delete
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody className="divide-y divide-border">
                      {data?.waitlist.map((member) => (
                        <TableRow key={member.id} className="hover:bg-muted/40">
                          <TableCell className="px-6 py-4">
                            {member.name}
                          </TableCell>
                          <TableCell className="px-6 py-4">
                            {member.email}
                          </TableCell>
                          <TableCell className="px-6 py-4">
                            {new Date(member.createdAt).toLocaleDateString()}
                          </TableCell>
                          <TableCell className="px-6 py-4 text-center">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                openDeleteModal(
                                  'waitlist',
                                  member.id,
                                  member.name,
                                )
                              }
                              className="text-destructive"
                              title="Delete"
                            >
                              <TrashIcon />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {data?.waitlist && data.waitlist.length > 0 && (
                  <div className="p-6 border-t border-border">
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() =>
                        openDeleteModal('waitlist', null, '', true)
                      }
                      className="w-full"
                    >
                      Delete All Waitlist Members
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          )}
          {section === 'ats' && (
            <Tabs
              value={atsView}
              onValueChange={(next) =>
                void router.push(adminHref('ats', next), undefined, {
                  shallow: true,
                })
              }
            >
              <TabsList aria-label="ATS">
                <TabsTrigger value="pipeline">Pipeline</TabsTrigger>
                <TabsTrigger value="settings">ATS settings</TabsTrigger>
              </TabsList>
              <TabsContent value="pipeline">
                <Card>
                  <AtsPipeline interviewEnabled={interviewEnabled} />
                </Card>
              </TabsContent>
              <TabsContent value="settings">
                <Card>
                  <AtsSettings interviewEnabled={interviewEnabled} />
                </Card>
              </TabsContent>
            </Tabs>
          )}
          {section === 'interviews' && interviewEnabled && (
            <Card>
              <InterviewSettings />
            </Card>
          )}
          {(section === 'budget' || section === 'attendance') && (
            <ComingSoon section={section} />
          )}
        </AdminWorkspace>
      )}
    </div>
  );
}
