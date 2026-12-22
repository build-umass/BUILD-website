import React, { useCallback, useState, useEffect } from 'react';
import { useSession, signIn, signOut } from 'next-auth/react';
import type { GetServerSideProps } from 'next';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/router';
import AtsPipeline from '../components/admin/AtsPipeline';
import AtsSettings from '../components/admin/AtsSettings';
import { AdminWorkspace, ComingSoon, WorkspaceOverview, adminHref, adminSection } from '../components/admin/AdminWorkspace';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { interviewsEnabled } from '../server/interview/feature';
import { INTERVIEW_WRITE_HEADERS } from '../types/interview';

const InterviewSettings = dynamic(() => import('../components/admin/InterviewSettings'));

interface AdminProps { interviewEnabled: boolean }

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
  <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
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

  const handleStatusToggle = async (role: 'software_developer' | 'product_manager') => {
    if (!statusLoaded || statusSaving) return;
    setStatusError('');
    setStatusSaving(true);
    try {
      const currentStatus = role === 'software_developer' ? sdApplicationStatus : pmApplicationStatus;
      const res = await fetch('/api/admin/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role, isOpen: !currentStatus }),
      });
      if (!res.ok) throw new Error('Could not update application status.');
      const { isOpen } = await res.json();
      if (role === 'software_developer') setSdApplicationStatus(isOpen);
      else setPmApplicationStatus(isOpen);
      if (isOpen) void router.push(adminHref('applications', role === 'software_developer' ? 'sd' : 'pm'), undefined, { shallow: true });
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
    isDeleteAll: boolean = false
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
        headers: { 'Content-Type': 'application/json', ...INTERVIEW_WRITE_HEADERS },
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
          .join(',')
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
      <div className="min-h-screen bg-white flex items-center justify-center">
        <div className="text-build-red-600 font-montserrat text-xl">Loading...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white font-montserrat">
      {/* Delete Confirmation Modal */}
      {deleteModal.isOpen && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg shadow-2xl p-8 max-w-md w-full mx-4">
            <h2 className="text-2xl font-bold text-red-600 mb-4 text-center">
              Confirm Delete
            </h2>
            <p className="text-gray-700 text-center mb-6">
              {deleteModal.isDeleteAll ? (
                <>
                  Are you sure you want to delete <strong>all {getTypeDisplayName(deleteModal.type)}</strong>?
                </>
              ) : (
                <>
                  Are you sure you want to delete <strong>{deleteModal.name}</strong>?
                </>
              )}
            </p>
            <p className="text-red-500 text-sm text-center mb-6 font-medium">
              {deleteModal.type !== 'waitlist' && (
                <>Deleting applications also permanently deletes their interview evaluations, scores and notes.{' '}</>
              )}
              This action cannot be undone.
            </p>
            <div className="flex space-x-4">
              <button
                onClick={closeDeleteModal}
                disabled={isDeleting}
                className="flex-1 px-4 py-3 bg-gray-200 text-gray-700 rounded-lg font-semibold hover:bg-gray-300 transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleDelete}
                disabled={isDeleting}
                className="flex-1 px-4 py-3 bg-red-600 text-white rounded-lg font-semibold hover:bg-red-700 transition-colors disabled:opacity-50"
              >
                {isDeleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Auth Modal */}
      {status !== 'authenticated' && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg shadow-2xl p-8 max-w-md w-full mx-4">
            <h2 className="text-2xl font-bold text-build-red-600 mb-6 text-center">
              Admin Access Required
            </h2>
            <form onSubmit={handleSubmit}>
              <div className="mb-4">
                <label htmlFor="password" className="block text-gray-700 font-medium mb-2">
                  Enter Password
                </label>
                <input
                  type="password"
                  id="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-build-red-600"
                  placeholder="Enter admin password"
                  autoFocus
                />
              </div>
              {error && (
                <div className="mb-4 text-red-600 text-sm text-center">{error}</div>
              )}
              <button
                type="submit"
                disabled={isLoading}
                className="w-full bg-build-red-600 text-white py-3 rounded-lg font-semibold hover:bg-build-red-700 transition-colors disabled:opacity-50"
              >
                {isLoading ? 'Authenticating...' : 'Access Dashboard'}
              </button>
            </form>
          </div>
        </div>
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
              onValueChange={(next) => void router.push(adminHref('applications', next), undefined, { shallow: true })}
            >
              <TabsList aria-label="Application settings" className="h-auto max-w-full flex-wrap justify-start">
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
                    {([
                      { role: 'software_developer', label: 'Software Developer', open: sdApplicationStatus },
                      { role: 'product_manager', label: 'Product Manager', open: pmApplicationStatus },
                    ] as const).map(({ role, label, open }) => (
                      <div key={role} className="flex flex-wrap items-center justify-between gap-3 py-4">
                        <div className="flex items-center gap-3">
                          <label htmlFor={`status-${role}`} className="text-sm font-medium">{label}</label>
                          {statusLoaded && <Badge variant={open ? 'default' : 'secondary'}>{open ? 'Open' : 'Closed'}</Badge>}
                        </div>
                        <Switch
                          id={`status-${role}`}
                          checked={open}
                          disabled={!statusLoaded || statusSaving}
                          onCheckedChange={() => void handleStatusToggle(role)}
                        />
                      </div>
                    ))}
                    {statusError && <p role="alert" className="py-3 text-sm text-destructive">{statusError}</p>}
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="sd">
                <Card>
                  <div className="p-6 space-y-6">
                    {data?.softwareDevelopers && data.softwareDevelopers.length > 0 && (
                      <div className="flex flex-wrap gap-3">
                        <button
                          onClick={() => exportToCSV(data.softwareDevelopers as unknown as Record<string, unknown>[], 'software-developers.csv')}
                          className="px-4 py-2 bg-blue-600 text-white rounded-lg font-semibold hover:bg-blue-700 transition-colors"
                        >
                          Export CSV
                        </button>
                        <button
                          onClick={() => openDeleteModal('software_developer', null, '', true)}
                          className="px-4 py-2 bg-red-600 text-white rounded-lg font-semibold hover:bg-red-700 transition-colors"
                        >
                          Delete All
                        </button>
                      </div>
                    )}
                    {data?.softwareDevelopers.map((dev) => (
                      <div key={dev.id} className="border border-gray-200 rounded-lg p-6 hover:shadow-lg transition-shadow relative">
                        {/* Delete Button */}
                        <button
                          onClick={() => openDeleteModal('software_developer', dev.id, dev.fullName)}
                          className="absolute top-4 right-4 text-red-500 hover:text-red-700 transition-colors p-2 rounded-lg hover:bg-red-50"
                          title="Delete"
                        >
                          <TrashIcon />
                        </button>

                        <div className="flex justify-between items-start mb-4 pr-12">
                          <div>
                            <h3 className="text-xl font-bold text-build-red-600">{dev.fullName}</h3>
                            <p className="text-gray-600">{dev.email}</p>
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
                                <span className="ml-2">({dev.previousApplicationDate})</span>
                              )}
                            </span>
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-4 mb-4">
                          <div>
                            <span className="font-semibold">Major(s):</span> {dev.majors}
                          </div>
                          {dev.minors && (
                            <div>
                              <span className="font-semibold">Minor(s):</span> {dev.minors}
                            </div>
                          )}
                          <div>
                            <span className="font-semibold">Hours/Week:</span> {dev.hoursPerWeek}
                          </div>
                          {dev.github && (
                            <div>
                              <span className="font-semibold">GitHub:</span>{' '}
                              <a href={dev.github} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                                {dev.github}
                              </a>
                            </div>
                          )}
                          {dev.linkedIn && (
                            <div>
                              <span className="font-semibold">LinkedIn:</span>{' '}
                              <a href={dev.linkedIn} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                                {dev.linkedIn}
                              </a>
                            </div>
                          )}
                          <div>
                            <span className="font-semibold">Resume:</span>{' '}
                            <a href={dev.resumeLink} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                              View
                            </a>
                          </div>
                        </div>
                        <div className="space-y-3">
                          <div>
                            <h4 className="font-semibold text-build-red-600 mb-1">Why BUILD?</h4>
                            <p className="text-gray-700 whitespace-pre-wrap">{dev.whyBuild}</p>
                          </div>
                          <div>
                            <h4 className="font-semibold text-build-red-600 mb-1">Project Experience</h4>
                            <p className="text-gray-700 whitespace-pre-wrap">{dev.projectExperience}</p>
                          </div>
                          <div>
                            <h4 className="font-semibold text-build-red-600 mb-1">Technology to Learn</h4>
                            <p className="text-gray-700 whitespace-pre-wrap">{dev.technologyToLearn}</p>
                          </div>
                        </div>
                        <div className="mt-4 text-sm text-gray-500">
                          Applied: {new Date(dev.createdAt).toLocaleDateString()}
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              </TabsContent>
              <TabsContent value="pm">
                <Card>
                  <div className="p-6 space-y-6">
                    {data?.productManagers && data.productManagers.length > 0 && (
                      <div className="flex flex-wrap gap-3">
                        <button
                          onClick={() => exportToCSV(data.productManagers as unknown as Record<string, unknown>[], 'product-managers.csv')}
                          className="px-4 py-2 bg-blue-600 text-white rounded-lg font-semibold hover:bg-blue-700 transition-colors"
                        >
                          Export CSV
                        </button>
                        <button
                          onClick={() => openDeleteModal('product_manager', null, '', true)}
                          className="px-4 py-2 bg-red-600 text-white rounded-lg font-semibold hover:bg-red-700 transition-colors"
                        >
                          Delete All
                        </button>
                      </div>
                    )}
                    {data?.productManagers.map((pm) => (
                      <div key={pm.id} className="border border-gray-200 rounded-lg p-6 hover:shadow-lg transition-shadow relative">
                        {/* Delete Button */}
                        <button
                          onClick={() => openDeleteModal('product_manager', pm.id, pm.fullName)}
                          className="absolute top-4 right-4 text-red-500 hover:text-red-700 transition-colors p-2 rounded-lg hover:bg-red-50"
                          title="Delete"
                        >
                          <TrashIcon />
                        </button>

                        <div className="flex justify-between items-start mb-4 pr-12">
                          <div>
                            <h3 className="text-xl font-bold text-build-red-600">{pm.fullName}</h3>
                            <p className="text-gray-600">{pm.email}</p>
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
                                <span className="ml-2">({pm.previousApplicationDate})</span>
                              )}
                            </span>
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-4 mb-4">
                          <div>
                            <span className="font-semibold">Major(s):</span> {pm.majors}
                          </div>
                          {pm.minors && (
                            <div>
                              <span className="font-semibold">Minor(s):</span> {pm.minors}
                            </div>
                          )}
                          <div>
                            <span className="font-semibold">Hours/Week:</span> {pm.hoursPerWeek}
                          </div>
                          {pm.linkedIn && (
                            <div>
                              <span className="font-semibold">LinkedIn:</span>{' '}
                              <a href={pm.linkedIn} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                                {pm.linkedIn}
                              </a>
                            </div>
                          )}
                          <div>
                            <span className="font-semibold">Resume:</span>{' '}
                            <a href={pm.resumeLink} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                              View
                            </a>
                          </div>
                        </div>
                        <div className="space-y-3">
                          <div>
                            <h4 className="font-semibold text-build-red-600 mb-1">Why BUILD?</h4>
                            <p className="text-gray-700 whitespace-pre-wrap">{pm.whyBuild}</p>
                          </div>
                          <div>
                            <h4 className="font-semibold text-build-red-600 mb-1">Leadership Experience</h4>
                            <p className="text-gray-700 whitespace-pre-wrap">{pm.leadershipExperience}</p>
                          </div>
                          <div>
                            <h4 className="font-semibold text-build-red-600 mb-1">Exciting Technology</h4>
                            <p className="text-gray-700 whitespace-pre-wrap">{pm.excitingTechnology}</p>
                          </div>
                        </div>
                        <div className="mt-4 text-sm text-gray-500">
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
                  <table className="min-w-full">
                    <thead className="bg-build-red-600 text-white">
                      <tr>
                        <th className="px-6 py-4 text-left">Name</th>
                        <th className="px-6 py-4 text-left">Email</th>
                        <th className="px-6 py-4 text-left">Joined</th>
                        <th className="px-6 py-4 text-center w-20">Delete</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200">
                      {data?.waitlist.map((member) => (
                        <tr key={member.id} className="hover:bg-gray-50">
                          <td className="px-6 py-4">{member.name}</td>
                          <td className="px-6 py-4">{member.email}</td>
                          <td className="px-6 py-4">
                            {new Date(member.createdAt).toLocaleDateString()}
                          </td>
                          <td className="px-6 py-4 text-center">
                            <button
                              onClick={() => openDeleteModal('waitlist', member.id, member.name)}
                              className="text-red-500 hover:text-red-700 transition-colors p-2 rounded-lg hover:bg-red-50"
                              title="Delete"
                            >
                              <TrashIcon />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {data?.waitlist && data.waitlist.length > 0 && (
                  <div className="p-6 border-t border-gray-200">
                    <button
                      onClick={() => openDeleteModal('waitlist', null, '', true)}
                      className="w-full py-3 bg-red-600 text-white rounded-lg font-semibold hover:bg-red-700 transition-colors"
                    >
                      Delete All Waitlist Members
                    </button>
                  </div>
                )}
              </div>
            </Card>
          )}
          {section === 'ats' && (
            <Tabs
              value={atsView}
              onValueChange={(next) => void router.push(adminHref('ats', next), undefined, { shallow: true })}
            >
              <TabsList aria-label="ATS">
                <TabsTrigger value="pipeline">Pipeline</TabsTrigger>
                <TabsTrigger value="settings">ATS settings</TabsTrigger>
              </TabsList>
              <TabsContent value="pipeline">
                <Card><AtsPipeline interviewEnabled={interviewEnabled} /></Card>
              </TabsContent>
              <TabsContent value="settings">
                <Card><AtsSettings interviewEnabled={interviewEnabled} /></Card>
              </TabsContent>
            </Tabs>
          )}
          {section === 'interviews' && interviewEnabled && (
            <Card><InterviewSettings /></Card>
          )}
          {(section === 'budget' || section === 'attendance') && <ComingSoon section={section} />}
        </AdminWorkspace>
      )}
    </div>
  );
}
