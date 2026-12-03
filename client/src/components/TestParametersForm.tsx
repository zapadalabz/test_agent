// client/src/components/TestParametersForm.tsx
import React, { useState } from 'react';
import { useTestContext } from '../context/TestContext';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

export const TestParametersForm = () => {
  const { 
    testMetadata, 
    setTestMetadata, 
    setActiveVersionId, 
    setBlueprint, 
    setBudgetMismatch,
    setLayout,
    setGeneratedQuestions
  } = useTestContext();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    title: testMetadata?.title || '',
    subject: testMetadata?.subject || 'Physics',
    gradeLevel: testMetadata?.gradeLevel || 'HL',
  });

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const testRes = await fetch(`${API_URL}/api/tests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(formData)
      });
      
      if (!testRes.ok) throw new Error('Failed to create test document');
      const testData = await testRes.json();
      
      // Initialize clean test workspace without requiring a blueprint
      setTestMetadata(testData.test);
      setActiveVersionId(testData.version._id);
      setBlueprint([]);
      setBudgetMismatch(false);
      setLayout([]);
      setGeneratedQuestions([]);
    } catch (err: any) {
      setError(err.message || 'An unexpected error occurred.');
    } finally {
      setLoading(false);
    }
  };

  // Once a test is active in the editor, show a compact header bar instead of the creation form
  if (testMetadata?._id) {
    return (
      <div className="max-w-4xl mx-auto bg-white px-6 py-4 rounded-lg shadow-sm border border-gray-200 flex justify-between items-center">
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-blue-600">Active Test Workspace</span>
          <h2 className="text-xl font-bold text-gray-800">
            {testMetadata.title} <span className="text-sm font-normal text-gray-500">({testMetadata.subject} • {testMetadata.gradeLevel})</span>
          </h2>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto bg-white p-8 rounded-lg shadow-md mt-6">
      <h2 className="text-2xl font-bold mb-6 text-gray-800">Create New Test</h2>
      
      {error && <div className="mb-4 p-3 bg-red-100 text-red-700 rounded">{error}</div>}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-1">
            <label className="block text-sm font-medium text-gray-700">Test Title</label>
            <input 
              type="text" 
              name="title" 
              required 
              placeholder="e.g. Unit 3 Mechanics Test"
              value={formData.title} 
              onChange={handleChange} 
              className="mt-1 block w-full rounded-md border-gray-300 shadow-sm p-2 border" 
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">Subject</label>
            <select name="subject" value={formData.subject} onChange={handleChange} className="mt-1 block w-full rounded-md border-gray-300 shadow-sm p-2 border">
              <option value="Physics">Physics</option>
              <option value="Biology">Biology</option>
              <option value="Chemistry">Chemistry</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">Level</label>
            <select name="gradeLevel" value={formData.gradeLevel} onChange={handleChange} className="mt-1 block w-full rounded-md border-gray-300 shadow-sm p-2 border">
              <option value="HL">HL</option>
              <option value="SL">SL</option>
            </select>
          </div>
        </div>

        <button 
          type="submit" 
          disabled={loading}
          className="w-full mt-6 bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 px-4 rounded focus:outline-none focus:shadow-outline disabled:opacity-50"
        >
          {loading ? 'Creating Test...' : 'Create Test & Start Importing JSON'}
        </button>
      </form>
    </div>
  );
};